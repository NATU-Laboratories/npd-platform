import { sql } from "drizzle-orm";
import { db } from "@/db";
import { PageTitle, Table, Td, Th } from "@/components/admin";
import { Card } from "@/components/ui/card";

export const metadata = { title: "Uso" };

const FEATURE_LABEL: Record<string, string> = {
  assistant: "Alexia (chat web y Teams)",
  supplier_reply: "Alexia · respuestas de proveedores",
  transcribe: "Voz · dictado",
  tts: "Voz · lectura en voz alta",
};
const fmt = new Intl.NumberFormat("es-ES", { useGrouping: "always" });
const n = (v: number | string | null | undefined) => fmt.format(Number(v ?? 0));

type UsageRow = { label: string; calls: number; input: number; cached: number; output: number; chars: number };

/** Consumo de IA agrupado por día, mes o año (hora de Madrid). */
function usageBy(unit: "day" | "month" | "year", since: string, fmt: string) {
  return db.execute<UsageRow>(sql`
    select to_char(date_trunc(${unit}, created_at at time zone 'Europe/Madrid'), ${fmt}) as label,
      count(*)::int as calls, coalesce(sum(input_tokens),0)::bigint as input, coalesce(sum(cached_tokens),0)::bigint as cached,
      coalesce(sum(output_tokens),0)::bigint as output, coalesce(sum(characters),0)::bigint as chars
    from ai_usage where created_at > now() - ${since}::interval
    group by 1 order by 1 desc`);
}

function UsageTable({ title, first, rows }: { title: string; first: string; rows: UsageRow[] }) {
  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold text-slate-900">{title}</h3>
      <Table>
        <thead>
          <tr>
            <Th>{first}</Th>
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
                <Td className="text-right tabular-nums">{n(r.calls)}</Td>
                <Td className="text-right tabular-nums">{n(r.input)}</Td>
                <Td className="text-right tabular-nums text-slate-500">{n(r.cached)}</Td>
                <Td className="text-right tabular-nums">{n(r.output)}</Td>
                <Td className="text-right tabular-nums">{n(r.chars)}</Td>
              </tr>
            ))
          ) : (
            <tr>
              <Td colSpan={6} className="text-slate-500">
                Sin consumo registrado todavía.
              </Td>
            </tr>
          )}
        </tbody>
      </Table>
    </div>
  );
}

export default async function UsagePage() {
  const [summary, perUser, perDay, aiTotals, aiDays, aiMonths, aiYears, aiFeatures, aiUsers] = await Promise.all([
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
    // Consumo de IA: hoy, este mes y este año (hora de Madrid)
    db.execute<{ period: string; calls: number; tokens: number; chars: number }>(sql`
      with b as (select date_trunc('day', now() at time zone 'Europe/Madrid') as d, date_trunc('month', now() at time zone 'Europe/Madrid') as m, date_trunc('year', now() at time zone 'Europe/Madrid') as y)
      select p.period, count(a.id)::int as calls, coalesce(sum(a.input_tokens + a.output_tokens),0)::bigint as tokens, coalesce(sum(a.characters),0)::bigint as chars
      from b cross join (values ('day'), ('month'), ('year')) as p(period)
      left join ai_usage a on (a.created_at at time zone 'Europe/Madrid') >= case p.period when 'day' then b.d when 'month' then b.m else b.y end
      group by p.period`),
    usageBy("day", "31 days", "YYYY-MM-DD"),
    usageBy("month", "13 months", "YYYY-MM"),
    usageBy("year", "10 years", "YYYY"),
    db.execute<UsageRow>(sql`
      select feature as label, count(*)::int as calls, coalesce(sum(input_tokens),0)::bigint as input, coalesce(sum(cached_tokens),0)::bigint as cached,
        coalesce(sum(output_tokens),0)::bigint as output, coalesce(sum(characters),0)::bigint as chars
      from ai_usage where (created_at at time zone 'Europe/Madrid') >= date_trunc('month', now() at time zone 'Europe/Madrid')
      group by 1 order by 2 desc`),
    db.execute<UsageRow>(sql`
      select coalesce(u.name, 'Sin persona (automático)') as label, count(*)::int as calls, coalesce(sum(a.input_tokens),0)::bigint as input,
        coalesce(sum(a.cached_tokens),0)::bigint as cached, coalesce(sum(a.output_tokens),0)::bigint as output, coalesce(sum(a.characters),0)::bigint as chars
      from ai_usage a left join users u on u.id = a.user_id
      where (a.created_at at time zone 'Europe/Madrid') >= date_trunc('month', now() at time zone 'Europe/Madrid')
      group by 1 order by sum(a.input_tokens + a.output_tokens) desc nulls last limit 50`),
  ]);
  const total = (p: string) => aiTotals.rows.find((r) => r.period === p);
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
            Tokens de Alexia (chat web y Teams) y de la lectura de respuestas de proveedores; caracteres de la voz. Se registra desde el {"15/12/2026"}; lo anterior no se guardaba.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {(
            [
              ["day", "Hoy"],
              ["month", "Este mes"],
              ["year", "Este año"],
            ] as const
          ).map(([k, l]) => {
            const t = total(k);
            return (
              <Card key={k} className="px-4 py-3">
                <p className="text-xs text-slate-500">{l}</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{n(t?.tokens)} tokens</p>
                <p className="mt-0.5 text-xs text-slate-500">
                  {n(t?.calls)} {Number(t?.calls) === 1 ? "consulta" : "consultas"} · {n(t?.chars)} caracteres de voz
                </p>
              </Card>
            );
          })}
        </div>
        <div className="flex flex-col gap-6">
          <UsageTable title="Este mes, por función" first="Función" rows={aiFeatures.rows.map((r) => ({ ...r, label: FEATURE_LABEL[r.label] ?? r.label }))} />
          <UsageTable title="Este mes, por persona" first="Persona" rows={aiUsers.rows} />
        </div>
        <UsageTable title="Por mes" first="Mes" rows={aiMonths.rows} />
        <UsageTable title="Por año" first="Año" rows={aiYears.rows} />
        <UsageTable title="Por día (últimos 30 días)" first="Día" rows={aiDays.rows} />
      </section>
    </>
  );
}
