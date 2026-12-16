import { describe, expect, it } from "vitest";
import { costEur, hasPrice, type AiPrices } from "./ai-pricing";

const prices: AiPrices = {
  usdToEur: 0.9,
  models: { "gpt-x": { input: 2, cached: 0.5, output: 8 }, "elevenlabs:eleven_v2": { perKChars: 0.3 } },
};

describe("coste de IA", () => {
  it("tokens: entrada sin caché, en caché y salida, en euros", () => {
    const u = { model: "gpt-x", provider: "openai", calls: 1, input: 1_000_000, cached: 400_000, output: 100_000, chars: 0 };
    // (600k·2 + 400k·0,5 + 100k·8) / 1M = 1,2 + 0,2 + 0,8 = 2,2 $ → 1,98 €
    expect(costEur(u, prices)).toBeCloseTo(1.98, 6);
    expect(hasPrice(u, prices)).toBe(true);
  });

  it("voz por caracteres y proveedor en la clave", () => {
    const u = { model: "eleven_v2", provider: "elevenlabs", calls: 2, input: 0, cached: 0, output: 0, chars: 10_000 };
    expect(costEur(u, prices)).toBeCloseTo(2.7, 6);
  });

  it("avisa si un modelo con consumo no tiene precio", () => {
    expect(hasPrice({ model: "otro", provider: "openai", calls: 1, input: 10, cached: 0, output: 5, chars: 0 }, prices)).toBe(false);
    expect(costEur({ model: "otro", provider: "openai", calls: 1, input: 10, cached: 0, output: 5, chars: 0 }, prices)).toBe(0);
  });
});
