import { sql } from "drizzle-orm";
import { db } from "@/db";
import { PageTitle, Table, Td, Th } from "@/components/admin";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { saveAiPricesAction } from "@/app/actions/admin";
import { AI_PRICES_DEFAULT, costEur, hasPrice, priceKey, type AiPrices, type ModelPrice } from "@/lib/ai-pricing";
import { MODEL } from "@/lib/server/assistant";
import { getSettings } from "@/lib/server/settings";
import { elevenLabsEnabled, TRANSCRIBE_MODEL, TTS_MODEL } from "@/lib/server/voice";

export const metadata = { title: "Uso" };

const FEATURE_LABEL: Record<string, string> = {
  assistant: "Alexia (chat web y Teams)",
  supplier_reply: "Alexia · respuestas de proveedores",
  transcribe: "Voz · dictado",
  tts: "Voz · lectura en voz alta",
};
const fmt = new Intl.NumberFormat("es-ES", { useGrouping: "always" });
const n = (v: number | string | null | undefined) => fmt.format(Number(v ?? 0));

const eurFmt = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: "always" });
const eur = (v: number) => (v > 0 && v < 0.01 ? "< 0,01 €" : eurFmt.format(v));

/** Consumo agrupado por día (hora de Madrid), función, persona y modelo: base de todos los totales. */
type RawRow = { day: string; feature: string; person: string; model: string; provider: string; calls: number; input: number; cached: number; output: number; chars: number };
type Agg = { calls: number; input: number; cached: number; output: number; chars: number; eur: number; unpriced: boolean };
type UsageRow = Agg & { label: string };

const emptyAgg = (): Agg => ({ calls: 0, input: 0, cached: 0, output: 0, chars: 0, eur: 0, unpriced: false });

/** Suma las filas por la clave indicada, con el coste en euros según los precios. */
function group(rows: RawRow[], key: (r: RawRow) => string | null, prices: AiPrices): UsageRow[] {
  const out = new Map<string, Agg>();
  for (const r of rows) {
    const k = key(r);
    if (k == null) continue;
    const u = { model: r.model, provider: r.provider, calls: Number(r.calls), input: Number(r.input), cached: Number(r.cached), output: Number(r.output), chars: Number(r.chars) };
    const a = out.get(k) ?? emptyAgg();
    a.calls += u.calls;
    a.input += u.input;
    a.cached += u.cached;
    a.output += u.output;
    a.chars += u.chars;
    a.eur += costEur(u, prices);
    a.unpriced ||= !hasPrice(u, prices);
    out.set(k, a);
  }
  return [...out.entries()].map(([label, a]) => ({ label, ...a }));
}

function UsageTable({ title, first, rows }: { title: string; first: string; rows: UsageRow[] }) {
  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold text-slate-900">{title}</h3>
      <Table>
        <thead>
          <tr>
            <Th>{first}</Th>
            <Th className="text-right">Coste</Th>
            <Th className="text-right">Consultas</Th>
            <Th className="text-right">Tokens entrada</Th>
            <Th className="text-right">De ellos en caché</Th>
            <Th className="text-right">Tokens salida</Th>
            <Th className="text-right">Caracteres de voz</Th>
          </tr>
        </thead>
        <tbody>
          {rows.length ? (
            rows.map((r) => (
              <tr key={r.label}>
                <Td>{r.label}</Td>
                <Td className="whitespace-nowrap text-right font-medium tabular-nums">
                  {eur(r.eur)}
                  {r.unpriced && (
                    <span className="ml-1 text-amber-600" title="Hay consumo de algún modelo sin precio configurado">
                      *
                    </span>
                  )}
                </Td>
                <Td className="text-right tabular-nums">{n(r.calls)}</Td>
                <Td className="text-right tabular-nums">{n(r.input)}</Td>
                <Td className="text-right tabular-nums text-slate-500">{n(r.cached)}</Td>
                <Td className="text-right tabular-nums">{n(r.output)}</Td>
                <Td className="text-right tabular-nums">{n(r.chars)}</Td>
              </tr>
            ))
          ) : (
            <tr>
              <Td colSpan={7} className="text-slate-500">
                Sin consumo registrado todavía.
              </Td>
            </tr>
          )}
        </tbody>
      </Table>
    </div>
  );
}

/** Hoy y hace 30 días, en hora de Madrid (AAAA-MM-DD). */
function madridDays() {
  const day = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Europe/Madrid" });
  const now = new Date();
  return { today: day(now), since30: day(new Date(now.getTime() - 30 * 86400_000)) };
}

/** Modelos que usa la plataforma ahora mismo (aunque aún no tengan consumo), para poner su precio. */
function knownModels(): { key: string; label: string; kind: "tokens" | "chars" }[] {
  const list: { key: string; label: string; kind: "tokens" | "chars" }[] = [
    { key: MODEL, label: "Alexia y respuestas de proveedores", kind: "tokens" },
    { key: TRANSCRIBE_MODEL, label: "Voz · dictado", kind: "tokens" },
    { key: TTS_MODEL, label: "Voz · lectura en voz alta (OpenAI)", kind: "chars" },
  ];
  if (elevenLabsEnabled()) list.push({ key: `elevenlabs:${process.env.ELEVENLABS_MODEL?.trim() || "eleven_multilingual_v2"}`, label: "Voz · lectura en voz alta (ElevenLabs)", kind: "chars" });
  return list;
}

function PricesForm({ prices, used }: { prices: AiPrices; used: { key: string; tokens: boolean; chars: boolean }[] }) {
  const rows = new Map<string, { label: string; tokens: boolean; chars: boolean }>();
  for (const k of knownModels()) rows.set(k.key, { label: k.label, tokens: k.kind === "tokens", chars: k.kind === "chars" });
  for (const u of used) {
    const r = rows.get(u.key) ?? { label: "Usado anteriormente", tokens: false, chars: false };
    rows.set(u.key, { ...r, tokens: r.tokens || u.tokens, chars: r.chars || u.chars });
  }
  for (const k of Object.keys(prices.models)) if (!rows.has(k)) rows.set(k, { label: "Precio guardado", tokens: true, chars: false });
  const v = (k: string, f: keyof ModelPrice) => prices.models[k]?.[f] ?? "";
  return (
    <details className="rounded-lg border border-slate-200 bg-white">
      <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-slate-800">Precios de la IA (para calcular el coste en euros)</summary>
      <form action={saveAiPricesAction} className="flex flex-col gap-4 border-t border-slate-100 px-4 py-4">
        <p className="text-xs text-slate-500">
          En dólares, como los publican OpenAI y ElevenLabs: tokens por cada millón y voz por cada 1.000 caracteres. Si no se pone el precio de entrada en caché, se usa
          el de entrada. Al cambiar un precio se recalcula todo el histórico.
        </p>
        <Field label="Cambio dólar → euro" hint="1 $ = … €" htmlFor="usd_to_eur" className="max-w-48">
          <Input id="usd_to_eur" name="usd_to_eur" inputMode="decimal" defaultValue={String(prices.usdToEur).replace(".", ",")} className="tabular-nums" />
        </Field>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-xs text-slate-500">
                <th className="py-1.5 pr-3 font-medium">Modelo</th>
                <th className="py-1.5 pr-3 font-medium">Entrada ($/M)</th>
                <th className="py-1.5 pr-3 font-medium">En caché ($/M)</th>
                <th className="py-1.5 pr-3 font-medium">Salida ($/M)</th>
                <th className="py-1.5 font-medium">Voz ($/1.000 car.)</th>
              </tr>
            </thead>
            <tbody>
              {[...rows.entries()].map(([k, r]) => (
                <tr key={k} className="border-t border-slate-100 align-top">
                  <td className="py-2 pr-3">
                    <p className="font-mono text-xs text-slate-800">{k}</p>
                    <p className="text-xs text-slate-500">{r.label}</p>
                  </td>
                  {(["input", "cached", "output"] as const).map((f) => (
                    <td key={f} className="py-2 pr-3">
                      {r.tokens ? (
                        <Input name={`price:${k}:${f}`} inputMode="decimal" defaultValue={String(v(k, f)).replace(".", ",")} className="w-24 tabular-nums" aria-label={`${k} · ${f}`} />
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>
                  ))}
                  <td className="py-2">
                    {r.chars ? (
                      <Input name={`price:${k}:perKChars`} inputMode="decimal" defaultValue={String(v(k, "perKChars")).replace(".", ",")} className="w-24 tabular-nums" aria-label={`${k} · voz`} />
                    ) : (
                      <span className="text-xs text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Button type="submit" className="self-start">
          Guardar precios
        </Button>
      </form>
    </details>
  );
}

export default async function UsagePage() {
  const [summary, perUser, perDay, aiRaw, settings] = await Promise.all([
    db.execute<{ active7: number; active30: number; sessions30: number }>(sql`
      select
        (select count(distinct user_id) from login_events where created_at > now() - interval '7 days')::int as active7,
        (select count(distinct user_id) from login_events where created_at > now() - interval '30 days')::int as active30,
        (select count(*) from login_events where created_at > now() - interval '30 days')::int as sessions30`),
    db.execute<{ name: string; sessions: number; requests: number; last: string | null }>(sql`
      select u.name,
        (select count(*) from login_events l where l.user_id = u.id and l.created_at > now() - interval '30 days')::int as sessions,
        (select count(*) from projects p where p.requester_id = u.id and p.status <> 'draft')::int as requests,
        u.last_login_at as last
      from users u where u.status = 'active' order by sessions desc, u.name limit 100`),
    db.execute<{ day: string; actions: number; users: number }>(sql`
      select to_char(date_trunc('day', created_at at time zone 'Europe/Madrid'), 'YYYY-MM-DD') as day,
        count(*)::int as actions, count(distinct actor_id)::int as users
      from activity_log where created_at > now() - interval '30 days'
      group by 1 order by 1 desc`),
    // Consumo de IA por día, función, persona y modelo (hora de Madrid)
    db.execute<RawRow>(sql`
      select to_char(date_trunc('day', a.created_at at time zone 'Europe/Madrid'), 'YYYY-MM-DD') as day, a.feature,
        coalesce(u.name, 'Sin persona (automático)') as person, a.model, a.provider,
        count(*)::int as calls, coalesce(sum(a.input_tokens),0)::bigint as input, coalesce(sum(a.cached_tokens),0)::bigint as cached,
        coalesce(sum(a.output_tokens),0)::bigint as output, coalesce(sum(a.characters),0)::bigint as chars
      from ai_usage a left join users u on u.id = a.user_id
      group by 1, 2, 3, 4, 5`),
    getSettings(),
  ]);
  const prices = settings.ai_prices ?? AI_PRICES_DEFAULT;
  const raw = aiRaw.rows;
  const { today, since30 } = madridDays();
  const thisMonth = today.slice(0, 7);
  const thisYear = today.slice(0, 4);
  const desc = (a: UsageRow, b: UsageRow) => (a.label < b.label ? 1 : -1);
  const byCost = (a: UsageRow, b: UsageRow) => b.eur - a.eur || b.input + b.output - (a.input + a.output);
  const totals = {
    day: group(raw, (r) => (r.day === today ? "x" : null), prices)[0],
    month: group(raw, (r) => (r.day.startsWith(thisMonth) ? "x" : null), prices)[0],
    year: group(raw, (r) => (r.day.startsWith(thisYear) ? "x" : null), prices)[0],
  };
  const aiDays = group(raw, (r) => (r.day >= since30 ? r.day : null), prices).sort(desc);
  const aiMonths = group(raw, (r) => r.day.slice(0, 7), prices).sort(desc).slice(0, 13);
  const aiYears = group(raw, (r) => r.day.slice(0, 4), prices).sort(desc);
  const aiFeatures = group(raw, (r) => (r.day.startsWith(thisMonth) ? (FEATURE_LABEL[r.feature] ?? r.feature) : null), prices).sort(byCost);
  const aiUsers = group(raw, (r) => (r.day.startsWith(thisMonth) ? r.person : null), prices).sort(byCost).slice(0, 50);
  const usedModels = [...new Set(raw.map((r) => priceKey(r)))].map((key) => ({
    key,
    tokens: raw.some((r) => priceKey(r) === key && Number(r.input) + Number(r.output) > 0),
    chars: raw.some((r) => priceKey(r) === key && Number(r.chars) > 0),
  }));
  const missing = usedModels.filter((m) => {
    const p = prices.models[m.key];
    return (m.tokens && (p?.input == null || p?.output == null)) || (m.chars && p?.perKChars == null);
  });
  const s = summary.rows[0]!;
  return (
    <>
      <PageTitle title="Uso" description="Usuarios activos, sesiones, solicitudes por usuario, acciones por día y consumo de IA." />
      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        {[
          ["Usuarios activos (7 días)", s.active7],
          ["Usuarios activos (30 días)", s.active30],
          ["Sesiones (30 días)", s.sessions30],
        ].map(([l, v]) => (
          <Card key={l} className="px-4 py-3">
            <p className="text-xs text-slate-500">{l}</p>
            <p className="mt-1 text-2xl font-semibold">{v}</p>
          </Card>
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Table>
          <thead>
            <tr>
              <Th>Usuario</Th>
              <Th className="text-right">Sesiones 30 d</Th>
              <Th className="text-right">Solicitudes</Th>
            </tr>
          </thead>
          <tbody>
            {perUser.rows.map((r) => (
              <tr key={r.name}>
                <Td>{r.name}</Td>
                <Td className="text-right tabular-nums">{r.sessions}</Td>
                <Td className="text-right tabular-nums">{r.requests}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
        <Table>
          <thead>
            <tr>
              <Th>Día</Th>
              <Th className="text-right">Acciones</Th>
              <Th className="text-right">Usuarios</Th>
            </tr>
          </thead>
          <tbody>
            {perDay.rows.map((r) => (
              <tr key={r.day}>
                <Td>{r.day}</Td>
                <Td className="text-right tabular-nums">{r.actions}</Td>
                <Td className="text-right tabular-nums">{r.users}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>

      <section className="mt-10 flex flex-col gap-6" aria-labelledby="consumo-ia">
        <div>
          <h2 id="consumo-ia" className="text-base font-semibold text-slate-900">
            Consumo de IA
          </h2>
          <p className="text-sm text-slate-500">
            Coste en euros, tokens de Alexia (chat web y Teams) y de la lectura de respuestas de proveedores, y caracteres de la voz. Se registra desde el 15/12/2026; lo
            anterior no se guardaba. El coste es una estimación con los precios configurados abajo.
          </p>
        </div>
        {missing.length > 0 && (
          <p role="status" className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">
            Falta el precio de {missing.map((m) => m.key).join(", ")}: su consumo no se cuenta en euros (marcado con *). Ponlo en «Precios de la IA», abajo.
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          {(
            [
              ["day", "Hoy"],
              ["month", "Este mes"],
              ["year", "Este año"],
            ] as const
          ).map(([k, l]) => {
            const t = totals[k] ?? { ...emptyAgg(), label: "" };
            return (
              <Card key={k} className="px-4 py-3">
                <p className="text-xs text-slate-500">{l}</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">
                  {eur(t.eur)}
                  {t.unpriced && <span className="ml-1 text-base text-amber-600">*</span>}
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  {n(t.input + t.output)} tokens · {n(t.calls)} {t.calls === 1 ? "consulta" : "consultas"} · {n(t.chars)} caracteres de voz
                </p>
              </Card>
            );
          })}
        </div>
        <UsageTable title="Este mes, por función" first="Función" rows={aiFeatures} />
        <UsageTable title="Este mes, por persona" first="Persona" rows={aiUsers} />
        <UsageTable title="Por mes" first="Mes" rows={aiMonths} />
        <UsageTable title="Por año" first="Año" rows={aiYears} />
        <UsageTable title="Por día (últimos 30 días)" first="Día" rows={aiDays} />
        <PricesForm prices={prices} used={usedModels} />
      </section>
    </>
  );
}
