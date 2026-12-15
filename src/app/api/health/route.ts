import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { devLoginEnabled, devLoginRequiresPassword } from "@/auth";
import { db } from "@/db";
import { graphConfigured } from "@/lib/graph/client";
import { mailDriver, mailRedirect, verifyBrevo, verifySmtp } from "@/lib/graph/mail";
import { inboxMailbox, inboxState } from "@/lib/server/inbox";
import { sharepointBase, storageDriver } from "@/lib/graph/storage";
import { assistantEnabled } from "@/lib/server/assistant";
import { teamsConfigured } from "@/lib/teams/bot";
import { directoryStatus } from "@/lib/server/assistant-actions";

export const dynamic = "force-dynamic";

/** Diagnóstico de configuración (sin revelar secretos). */
export async function GET() {
  let database: { ok: boolean; tables?: number; error?: string };
  try {
    const { rows } = await db.execute<{ n: number }>(sql`select count(*)::int as n from information_schema.tables where table_schema = 'public'`);
    database = { ok: true, tables: rows[0]?.n };
  } catch (err) {
    const cause = err instanceof Error && err.cause instanceof Error ? err.cause : err;
    const msg = cause instanceof Error ? cause.message : String(cause);
    database = { ok: false, error: msg.replace(/postgres(ql)?:\/\/[^\s]+/g, "<url>").slice(0, 300) };
  }
  const env = (k: string) => Boolean(process.env[k]);
  const entra = await entraDiagnostics();
  const body = {
    database,
    auth: {
      AUTH_SECRET: env("AUTH_SECRET"),
      APP_URL: process.env.APP_URL ?? null,
      ADMIN_EMAILS: env("ADMIN_EMAILS"),
      microsoftEntraId: env("AUTH_MICROSOFT_ENTRA_ID_ID") && env("AUTH_MICROSOFT_ENTRA_ID_SECRET"),
      entra,
      provisionalLogin: devLoginEnabled,
      provisionalLoginPassword: devLoginRequiresPassword,
    },
    graph: graphConfigured(),
    storage: storageDriver() === "sharepoint" ? { driver: "sharepoint", ...(await sharepointCheck()) } : storageDriver(),
    mail: {
      driver: mailDriver(),
      from: mailDriver() === "smtp" ? process.env.MAIL_FROM || process.env.SMTP_USER || null : mailDriver() === "brevo" ? process.env.MAIL_FROM ?? null : mailDriver() === "graph" ? process.env.MAIL_SENDER ?? null : null,
      testMode: mailRedirect().length > 0,
      ...(mailDriver() === "smtp" ? { smtp: await verifySmtp() } : {}),
      ...(mailDriver() === "brevo" ? { brevo: await verifyBrevo() } : {}),
      inbound: await inboundHealth(),
    },
    cron: env("CRON_SECRET"),
    assistant: assistantEnabled(),
    teamsBot: teamsConfigured(),
    // Alexia busca compañeros por nombre en el directorio de Microsoft 365
    directory: await directoryStatus(),
  };
  return NextResponse.json(body, { status: database.ok && body.auth.AUTH_SECRET ? 200 : 500 });
}

/** Lectura del buzón de la plataforma (sin datos sensibles). */
async function inboundHealth() {
  const mailbox = await inboxMailbox();
  if (!mailbox) return { enabled: false };
  const s = await inboxState();
  return { enabled: true, mailbox, subscribed: !!s?.id && s.mailbox === mailbox && !s.error, expiresAt: s?.expiresAt ?? null, error: s?.error ?? null };
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Comprueba la configuración del login con Microsoft sin mostrar ningún valor secreto. */
async function entraDiagnostics() {
  const id = (process.env.AUTH_MICROSOFT_ENTRA_ID_ID ?? "").trim();
  const secret = process.env.AUTH_MICROSOFT_ENTRA_ID_SECRET ?? "";
  const issuer = (process.env.AUTH_MICROSOFT_ENTRA_ID_ISSUER ?? "").trim();
  const tenant = (process.env.AUTH_MICROSOFT_ENTRA_ID_TENANT_ID ?? "").trim();
  const problems: string[] = [];
  if (!id) problems.push("Falta AUTH_MICROSOFT_ENTRA_ID_ID");
  else if (!GUID.test(id)) problems.push("AUTH_MICROSOFT_ENTRA_ID_ID no tiene formato de Id. de aplicación (cliente)");
  if (!secret) problems.push("Falta AUTH_MICROSOFT_ENTRA_ID_SECRET");
  else if (GUID.test(secret.trim())) problems.push("AUTH_MICROSOFT_ENTRA_ID_SECRET parece el «Id. de secreto»: hay que poner el «Valor»");
  else if (secret !== secret.trim()) problems.push("AUTH_MICROSOFT_ENTRA_ID_SECRET tiene espacios al principio o al final");
  if (!tenant) problems.push("Falta AUTH_MICROSOFT_ENTRA_ID_TENANT_ID");
  else if (!GUID.test(tenant)) problems.push("AUTH_MICROSOFT_ENTRA_ID_TENANT_ID no tiene formato de Id. de directorio (inquilino)");
  else if (tenant === id) problems.push("AUTH_MICROSOFT_ENTRA_ID_TENANT_ID es igual al Id. de aplicación: debe ser el Id. de directorio (inquilino)");
  let discovery: "ok" | string = "sin comprobar";
  const m = issuer.match(/^https:\/\/login\.microsoftonline\.com\/([^/]+)\/v2\.0\/?$/);
  if (!issuer) problems.push("Falta AUTH_MICROSOFT_ENTRA_ID_ISSUER");
  else if (!m) problems.push("AUTH_MICROSOFT_ENTRA_ID_ISSUER debe ser https://login.microsoftonline.com/<Id. de inquilino>/v2.0");
  else {
    // Se compara con el emisor que publica Microsoft (la barra final se quita en src/auth.ts)
    if (tenant && m[1] !== tenant) problems.push("El inquilino del ISSUER no coincide con AUTH_MICROSOFT_ENTRA_ID_TENANT_ID");
    try {
      const r = await fetch(`${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
      discovery = r.ok ? "ok" : `Microsoft responde ${r.status} (revisa el Id. de inquilino del ISSUER)`;
      if (!r.ok) problems.push(discovery);
      else {
        // Misma comparación que hace el login: el emisor publicado debe coincidir con el configurado (sin barra final)
        const published = String(((await r.json()) as { issuer?: string }).issuer ?? "");
        if (published && published !== issuer.replace(/\/+$/, "")) problems.push("El emisor que publica Microsoft no coincide con AUTH_MICROSOFT_ENTRA_ID_ISSUER");
      }
    } catch (err) {
      discovery = `No se pudo contactar con Microsoft: ${err instanceof Error ? err.message : String(err)}`;
      problems.push(discovery);
    }
  }
  const appUrl = process.env.APP_URL ?? "";
  if (appUrl && !/^https:\/\/[^/\s]+\/?$/.test(appUrl)) problems.push("APP_URL debe ser la dirección pública completa, p. ej. https://npd.natulaboratories.es");
  return { ok: problems.length === 0, discovery, problems, redirectUri: `${(process.env.APP_URL ?? "").replace(/\/$/, "")}/api/auth/callback/microsoft-entra-id` };
}

/** Comprueba que se llega a la carpeta base de SharePoint (sin revelar ids). */
async function sharepointCheck() {
  try {
    const base = await sharepointBase();
    return base ? { ok: true, folder: base.name } : { ok: true, folder: "(raíz de la biblioteca)" };
  } catch (err) {
    return { ok: false, error: (err instanceof Error ? err.message : String(err)).slice(0, 200) };
  }
}
