/**
 * Coste del consumo de IA. Módulo puro.
 * Los precios se configuran en Backoffice → Uso, en dólares como los publican los proveedores:
 * tokens por millón (entrada, entrada en caché y salida) y voz por cada 1.000 caracteres.
 */
export type ModelPrice = { input?: number | null; cached?: number | null; output?: number | null; perKChars?: number | null };
export type AiPrices = { usdToEur: number; models: Record<string, ModelPrice> };

export const AI_PRICES_DEFAULT: AiPrices = { usdToEur: 0.9, models: {} };

export type UsageAgg = { model: string; provider: string; calls: number; input: number; cached: number; output: number; chars: number };

/** Clave del precio: el modelo (con el proveedor delante si no es OpenAI). */
export const priceKey = (u: { model: string; provider: string }) => (u.provider && u.provider !== "openai" ? `${u.provider}:${u.model}` : u.model);

/** ¿Tiene precio todo lo que ha consumido este modelo? */
export function hasPrice(u: UsageAgg, prices: AiPrices) {
  const p = prices.models[priceKey(u)];
  if (!p) return u.input + u.output + u.chars === 0;
  const tokensOk = u.input + u.output === 0 || (p.input != null && p.output != null);
  const charsOk = u.chars === 0 || p.perKChars != null;
  return tokensOk && charsOk;
}

/** Coste en euros (lo que no tiene precio cuenta como 0; usa hasPrice para avisar). */
export function costEur(u: UsageAgg, prices: AiPrices) {
  const p = prices.models[priceKey(u)] ?? {};
  const uncached = Math.max(0, u.input - u.cached);
  const usd =
    (uncached * (p.input ?? 0) + u.cached * (p.cached ?? p.input ?? 0) + u.output * (p.output ?? 0)) / 1_000_000 + (u.chars / 1000) * (p.perKChars ?? 0);
  return usd * (prices.usdToEur || 0);
}
