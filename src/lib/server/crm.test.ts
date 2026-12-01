import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

describe("consultarCrm", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("sin configurar no llama al CRM", async () => {
    vi.stubEnv("CRM_BRIDGE_URL", "");
    vi.stubEnv("CRM_BRIDGE_SECRET", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { consultarCrm, crmEnabled } = await import("./crm");
    expect(crmEnabled()).toBe(false);
    expect(await consultarCrm("a@natu.es", "resumen_pipeline", {})).toMatch(/no está configurada/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("envía el email de la persona, la clave y quita los campos vacíos", async () => {
    vi.stubEnv("CRM_BRIDGE_URL", "https://crm.example/");
    vi.stubEnv("CRM_BRIDGE_SECRET", "s3cr3t-s3cr3t-s3cr3t-s3cr3t");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ resultado: '{"total":5}', crm_url: "https://crm.example" })));
    vi.stubGlobal("fetch", fetchMock);
    const { consultarCrm } = await import("./crm");
    const out = await consultarCrm("gtur@natu.es", "buscar_clientes", { comercial: "Gustavo", texto: undefined });
    const [calledUrl, init] = fetchMock.mock.calls[0]!;
    expect(calledUrl).toBe("https://crm.example/api/bridge");
    expect(init.headers.Authorization).toBe("Bearer s3cr3t-s3cr3t-s3cr3t-s3cr3t");
    expect(JSON.parse(init.body)).toEqual({ email: "gtur@natu.es", herramienta: "buscar_clientes", input: { comercial: "Gustavo" } });
    expect(out).toContain('{"total":5}');
    expect(out).toContain("https://crm.example/clientes/<id>");
  });

  it("explica el error si la clave no es válida o el CRM no responde", async () => {
    vi.stubEnv("CRM_BRIDGE_URL", "https://crm.example");
    vi.stubEnv("CRM_BRIDGE_SECRET", "x".repeat(30));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 401 })));
    const { consultarCrm } = await import("./crm");
    expect(await consultarCrm("a@natu.es", "resumen_pipeline", {})).toMatch(/rechazado/);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("timeout")));
    expect(await consultarCrm("a@natu.es", "resumen_pipeline", {})).toMatch(/no responde/);
  });
});
