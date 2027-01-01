import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => ({ db: {} }));
vi.mock("./authz", () => ({ isAdmin: (u: { roles: string[] }) => u.roles.includes("admin"), isGlobalDecider: () => false, isActive: () => true, loadUser: vi.fn() }));
vi.mock("./errors", () => ({ logError: vi.fn() }));
vi.mock("@/lib/teams/connector", () => ({ sendProactive: vi.fn() }));
vi.mock("@/lib/server/assistant", () => ({}));
vi.mock("@/lib/server/assistant-actions", () => ({ MARKETING_APPROVAL: "marketing_approval" }));

const base = { id: "u1", email: "persona@natuaromatic.com", name: "Persona", status: "active" as const, roles: [] as never[], departmentIds: [], departmentKeys: [] as string[], deciderFor: [] };
const KEY = "k".repeat(64);

describe("departamento de marketing", () => {
  beforeEach(() => {
    process.env.MARKETING_AGENT_URL = "https://marketing.test/";
    process.env.MARKETING_AGENT_KEY = KEY;
  });
  afterEach(() => vi.unstubAllGlobals());

  it("pregunta en nombre de la persona, con la clave, y cuenta el motivo si no puede", async () => {
    const fetchMock = vi.fn(async () => new Response('{"error":"Esta persona no puede aprobar"}', { status: 400 }));
    vi.stubGlobal("fetch", fetchMock);
    const { askMarketing } = await import("./marketing-agent");
    expect(await askMarketing(base, "ver_aprobacion", { id: "x" })).toBe("Esta persona no puede aprobar");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://marketing.test/v1/alexia");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(String(init.body))).toEqual({ email: base.email, herramienta: "ver_aprobacion", input: { id: "x" } });
  });

  it("si al decidir no llega respuesta, avisa de que puede haberse hecho", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("timeout"))));
    const { callMarketing } = await import("./marketing-agent");
    await expect(callMarketing(base, "decidir")).rejects.toThrow(/Puede que se haya hecho/);
  });

  it("solo entran avisos con la clave, y ninguno si no está configurada", async () => {
    const { marketingRequestOk } = await import("./marketing-agent");
    expect(marketingRequestOk(`Bearer ${KEY}`)).toBe(true);
    expect(marketingRequestOk("Bearer otra")).toBe(false);
    expect(marketingRequestOk(null)).toBe(false);
    process.env.MARKETING_AGENT_KEY = "";
    expect(marketingRequestOk("Bearer ")).toBe(false);
  });

  it("en Teams separa los párrafos sin romper las listas", async () => {
    const { forTeams } = await import("./marketing-agent");
    expect(forTeams("Uno\nDos\n\n**Lista**\n- a\n- b")).toBe("Uno\n\nDos\n\n**Lista**\n- a\n- b");
  });

  it("publicar pide un sí claro a lo último que se ha enseñado", async () => {
    const { answerTo } = await import("@/lib/teams/bot");
    const approve = { kind: "marketing_approval", payload: { aprobar: true }, summary: { title: "Aprobar: Publicar post" } };
    const reject = { kind: "marketing_approval", payload: { aprobar: false }, summary: { title: "Rechazar: Publicar post" } };
    const shown = "---\n**Aprobar: Publicar post**\n- …";
    expect(answerTo("sí", approve, shown)).toBe("confirm");
    expect(answerTo("Apruébalo", approve, shown)).toBe("confirm");
    for (const t of ["vale", "ok", "perfecto", "recházalo", "sí, recházalo"]) expect(answerTo(t, approve, shown)).toBeNull();
    expect(answerTo("sí", approve, "¿Quieres que te cuente los proyectos en riesgo?")).toBeNull();
    expect(answerTo("no", approve, undefined)).toBe("cancel");
    expect(answerTo("recházalo", reject, "**Rechazar: Publicar post**")).toBe("confirm");
    expect(answerTo("apruébalo", reject, "**Rechazar: Publicar post**")).toBeNull();
  });

  it("las demás acciones de Alexia se confirman igual que antes", async () => {
    const { answerTo } = await import("@/lib/teams/bot");
    const text = { kind: "text", payload: {}, summary: { title: "Aviso a Ana" } };
    for (const t of ["sí", "vale", "envíalo"]) expect(answerTo(t, text, undefined)).toBe("confirm");
    expect(answerTo("no", text, undefined)).toBe("cancel");
    for (const t of ["apruébalo", "recházalo"]) expect(answerTo(t, text, undefined)).toBeNull();
  });
});
