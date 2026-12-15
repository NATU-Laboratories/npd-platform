import "server-only";
import { db } from "@/db";
import { aiUsage } from "@/db/schema";

/** Forma del `usage` de la API de OpenAI (Responses y audio). */
type OpenAIUsage = {
  input_tokens?: number;
  output_tokens?: number;
  input_tokens_details?: { cached_tokens?: number } | null;
  output_tokens_details?: { reasoning_tokens?: number } | null;
} | null | undefined;

type Entry = {
  feature: "assistant" | "supplier_reply" | "transcribe" | "tts";
  provider?: "openai" | "elevenlabs";
  model: string;
  userId?: string | null;
  channel?: string | null;
  usage?: OpenAIUsage;
  characters?: number;
};

/** Apunta el consumo de una llamada a la IA. Nunca falla: si no se puede guardar, se ignora. */
export async function recordAiUsage(e: Entry) {
  try {
    const u = e.usage ?? {};
    await db.insert(aiUsage).values({
      feature: e.feature,
      provider: e.provider ?? "openai",
      model: e.model.slice(0, 100),
      userId: e.userId ?? null,
      channel: e.channel ?? null,
      inputTokens: u.input_tokens ?? 0,
      cachedTokens: u.input_tokens_details?.cached_tokens ?? 0,
      outputTokens: u.output_tokens ?? 0,
      reasoningTokens: u.output_tokens_details?.reasoning_tokens ?? 0,
      characters: e.characters ?? 0,
    });
  } catch (err) {
    console.error("[ai-usage] no se pudo registrar el consumo", err);
  }
}
