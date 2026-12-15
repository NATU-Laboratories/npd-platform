import { NextResponse } from "next/server";
import { runJobs } from "@/lib/server/jobs";
import { logError } from "@/lib/server/errors";
import { syncInbox } from "@/lib/server/inbox";
import { runWatchdog } from "@/lib/server/watchdog";

export const maxDuration = 60;

/** Revisión diaria (Vercel Cron): avisos proactivos de Alexia, buzón de la plataforma y reintentos de la cola. Protegido con CRON_SECRET. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  if (!secret || auth !== `Bearer ${secret}`) {
    // Si es el cron de Vercel (o falta la clave), queda registrado (sin valores) en Backoffice → Errores
    const fromVercelCron = /vercel-cron/i.test(
      req.headers.get("user-agent") ?? "",
    );
    if (fromVercelCron || !secret)
      await logError(
        "cron:unauthorized",
        new Error(
          !secret
            ? "Falta CRON_SECRET en Vercel"
            : auth
              ? "La clave del cron no coincide con CRON_SECRET"
              : "Llamada al cron sin clave",
        ),
        {
          userAgent: req.headers.get("user-agent")?.slice(0, 80) ?? null,
        },
      ).catch(() => undefined);
    return new NextResponse("Unauthorized", { status: 401 });
  }
  try {
    // Avisos proactivos de Alexia primero: sus emails entran en la cola que se procesa a continuación
    // ?resumen=1 fuerza el resumen semanal (para probarlo un día que no sea lunes)
    const alerts = await runWatchdog({
      forceWeekly: new URL(req.url).searchParams.get("resumen") === "1",
    });
    // Buzón de la plataforma: renovar la suscripción de Graph y recoger respuestas de proveedores perdidas
    const inbox = await syncInbox().catch(
      async (err) => (await logError("cron:inbox", err), { error: true }),
    );
    const result = await runJobs({ limit: 50 });
    return NextResponse.json({ ...result, alerts, inbox });
  } catch (err) {
    await logError("cron:jobs", err);
    return NextResponse.json({ error: "cron failed" }, { status: 500 });
  }
}
