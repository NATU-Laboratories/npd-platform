import "server-only";
import OpenAI from "openai";
import { recordAiUsage } from "./ai-usage";

/**
 * Voz de Alexia: transcripción de lo que dice la persona y lectura en voz alta de las
 * respuestas (API de OpenAI). Los modelos y la voz se pueden cambiar sin tocar código.
 */
export const TRANSCRIBE_MODEL = process.env.OPENAI_TRANSCRIBE_MODEL || "gpt-4o-mini-transcribe";
export const TTS_MODEL = process.env.OPENAI_TTS_MODEL || "gpt-4o-mini-tts";
const TTS_VOICE = process.env.OPENAI_TTS_VOICE || "coral";

let client: OpenAI | null = null;
const getClient = () => (client ??= new OpenAI());

export const MAX_AUDIO_BYTES = 15 * 1024 * 1024;

export async function transcribe(file: File, userId?: string) {
  const res = await getClient().audio.transcriptions.create({
    file,
    model: TRANSCRIBE_MODEL,
    language: "es",
    // Vocabulario de la plataforma para que no se equivoque con los términos propios
    prompt: "Plataforma de proyectos NPD de NATU Laboratories: reposiciones, P1, P2, cotización, arte final, etiqueta, estuche, brief, Marketing, Diseño, Calidad, Compras, Alexia.",
  });
  await recordAiUsage({ feature: "transcribe", model: TRANSCRIBE_MODEL, userId, usage: (res as { usage?: { input_tokens?: number; output_tokens?: number } }).usage });
  return res.text.trim();
}

/** Texto apto para leer en voz alta: sin markdown, enlaces ni emojis. */
export function speakable(text: string) {
  return text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`#>]/g, "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/\n{2,}/g, ".\n")
    .replace(/[ \t]+/g, " ")
    .trim()
    .slice(0, 4000);
}

const OPENAI_INSTRUCTIONS = "Habla en español de España, con tono cercano, natural y algo de chispa, como una compañera de trabajo resolutiva. Ritmo ágil.";

async function speakOpenAI(input: string) {
  const res = await getClient().audio.speech.create({ model: TTS_MODEL, voice: TTS_VOICE, input, instructions: OPENAI_INSTRUCTIONS, response_format: "mp3" });
  return res.arrayBuffer();
}

/**
 * ElevenLabs (voz más natural, la misma que en el CRM). Se activa con ELEVENLABS_API_KEY + ELEVENLABS_VOICE_ID.
 * Modelo: ELEVENLABS_MODEL (por defecto eleven_multilingual_v2; eleven_flash_v2_5 = más rápido, eleven_v3 = más expresivo).
 */
async function speakElevenLabs(input: string) {
  const voice = process.env.ELEVENLABS_VOICE_ID!.trim();
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY!.trim(), "Content-Type": "application/json", Accept: "audio/mpeg" },
    body: JSON.stringify({
      text: input,
      model_id: process.env.ELEVENLABS_MODEL?.trim() || "eleven_multilingual_v2",
      language_code: "es",
      voice_settings: { stability: 0.45, similarity_boost: 0.8, style: 0.2, use_speaker_boost: true },
    }),
  });
  if (!res.ok) throw new Error(`ElevenLabs ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.arrayBuffer();
}

export const elevenLabsEnabled = () => !!(process.env.ELEVENLABS_API_KEY?.trim() && process.env.ELEVENLABS_VOICE_ID?.trim());

export async function speak(text: string, userId?: string) {
  const input = speakable(text);
  if (elevenLabsEnabled()) {
    try {
      const audio = await speakElevenLabs(input);
      await recordAiUsage({ feature: "tts", provider: "elevenlabs", model: process.env.ELEVENLABS_MODEL?.trim() || "eleven_multilingual_v2", userId, characters: input.length });
      return audio;
    } catch (e) {
      console.error("[voz] ElevenLabs falló; uso la voz de OpenAI.", e);
    }
  }
  const audio = await speakOpenAI(input);
  await recordAiUsage({ feature: "tts", model: TTS_MODEL, userId, characters: input.length });
  return audio;
}
