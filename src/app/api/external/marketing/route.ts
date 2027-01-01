import { logError } from "@/lib/server/errors";
import { deliverMarketingNotice, marketingNoticeInput, marketingRequestOk } from "@/lib/server/marketing-agent";

export const maxDuration = 30;

/** Avisos del departamento de marketing para que Alexia se los cuente a las personas. De servidor a servidor, con MARKETING_AGENT_KEY. */
export async function POST(req: Request) {
  if (!marketingRequestOk(req.headers.get("authorization"))) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const body = marketingNoticeInput.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Petición no válida" }, { status: 400 });
  try {
    return Response.json(await deliverMarketingNotice(body.data));
  } catch (err) {
    await logError("marketing:notice", err);
    return Response.json({ error: "No se ha podido entregar el aviso" }, { status: 500 });
  }
}
