import { randomUUID } from "node:crypto";
import type { Model } from "@/db/schema";
import { env } from "@/lib/env";
import { secret } from "@/lib/secrets";
import type { ModelProvider, TtsInputs } from "./types";

// ElevenLabs text-to-speech, called directly with the account's own API key.
// API reference: elevenlabs.io/docs/api-reference/text-to-speech/convert
//                elevenlabs.io/docs/api-reference/voices/search
// Speech comes back in one call, so a job is "done" as soon as it's submitted and the
// audio is made when the worker asks for the result.

function base() {
  return env().ELEVENLABS_BASE_URL.replace(/\/$/, "");
}

async function errorText(res: Response): Promise<string> {
  const text = await res.text();
  try {
    const body = JSON.parse(text) as { detail?: unknown };
    const d = body.detail;
    if (typeof d === "string") return d;
    if (Array.isArray(d)) return d.map((x) => (x && typeof x === "object" && "msg" in x ? String(x.msg) : JSON.stringify(x))).join("; ");
    if (d && typeof d === "object" && "message" in d) return String((d as { message: unknown }).message);
  } catch {
    // not JSON
  }
  return text.slice(0, 300) || res.statusText;
}

const unit = (n: number) => Math.min(1, Math.max(0, n));

/** voice_settings for the request: speed always, the others only when the Voice page set them. */
function voiceSettings(model: Model, t: TtsInputs) {
  // ElevenLabs accepts speeds from 0.7 to 1.2.
  const s: Record<string, number> = { speed: Math.min(1.2, Math.max(0.7, t.speed ?? 1)) };
  if (typeof t.stability === "number") {
    // Eleven v3 only takes three stability settings (creative, natural, robust).
    s.stability = model.endpoint === "eleven_v3" ? Math.round(unit(t.stability) * 2) / 2 : unit(t.stability);
  }
  if (typeof t.similarity === "number") s.similarity_boost = unit(t.similarity);
  if (typeof t.style === "number") s.style = unit(t.style);
  return s;
}

export const elevenlabsProvider: ModelProvider = {
  name: "elevenlabs",

  configured() {
    return Boolean(secret("ELEVENLABS_API_KEY"));
  },

  async submit() {
    return { jobId: `el-${randomUUID()}` };
  },

  async check() {
    return { state: "done" };
  },

  async result(model, _jobId, inputs) {
    if (model.kind !== "tts") throw new Error(`ElevenLabs can't run ${model.kind} models`);
    const t = inputs as TtsInputs;
    const res = await fetch(`${base()}/v1/text-to-speech/${encodeURIComponent(t.voice)}?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "xi-api-key": secret("ELEVENLABS_API_KEY") ?? "", "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify({
        text: t.text,
        model_id: model.endpoint,
        voice_settings: voiceSettings(model, t),
      }),
    });
    if (!res.ok) throw new Error(`ElevenLabs HTTP ${res.status}: ${await errorText(res)}`);
    const data = Buffer.from(await res.arrayBuffer());
    if (!data.length) throw new Error("ElevenLabs returned no audio");
    return { outputs: [{ data, contentType: res.headers.get("content-type")?.split(";")[0] || "audio/mpeg" }] };
  },
};

// ---------- The account's voices (premade, cloned, designed…), cached for a minute ----------

export type Voice = { id: string; label: string };
const VOICES_TTL_MS = 60_000; // short, so a voice added in ElevenLabs shows up within a minute
const g = globalThis as unknown as { __elevenVoices?: { at: number; key: string; voices: Voice[] } };

type VoicesPage = {
  voices?: { voice_id: string; name?: string; category?: string; labels?: Record<string, string> }[];
  has_more?: boolean;
  next_page_token?: string | null;
};

function voiceLabel(v: NonNullable<VoicesPage["voices"]>[number]): string {
  const extra = [v.category && v.category !== "premade" ? v.category : null, v.labels?.accent, v.labels?.gender].filter(Boolean);
  return `${v.name ?? v.voice_id}${extra.length ? ` (${extra.join(", ")})` : ""}`;
}

/** Voices on the account. Empty when there's no key or ElevenLabs can't be reached. */
export async function elevenVoices(): Promise<Voice[]> {
  const key = secret("ELEVENLABS_API_KEY");
  if (!key) return [];
  const c = g.__elevenVoices;
  if (c && c.key === key && Date.now() - c.at < VOICES_TTL_MS) return c.voices;
  try {
    const voices: Voice[] = [];
    let token: string | null | undefined;
    for (let page = 0; page < 10; page++) {
      const url = new URL(`${base()}/v2/voices`);
      url.searchParams.set("page_size", "100");
      if (token) url.searchParams.set("next_page_token", token);
      const res = await fetch(url, { headers: { "xi-api-key": key }, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`ElevenLabs HTTP ${res.status}: ${await errorText(res)}`);
      const body = (await res.json()) as VoicesPage;
      for (const v of body.voices ?? []) voices.push({ id: v.voice_id, label: voiceLabel(v) });
      if (!body.has_more || !body.next_page_token) break;
      token = body.next_page_token;
    }
    voices.sort((a, b) => a.label.localeCompare(b.label));
    g.__elevenVoices = { at: Date.now(), key, voices };
    return voices;
  } catch (err) {
    console.warn("[elevenlabs] couldn't list voices:", err instanceof Error ? err.message : err);
    return c?.key === key ? c.voices : []; // keep the last good list if there is one
  }
}

/** The model with the account's live voice list (only ElevenLabs models change). */
export async function withLiveVoices(model: Model): Promise<Model> {
  if (model.provider !== "elevenlabs" || model.kind !== "tts") return model;
  const voices = await elevenVoices();
  return voices.length ? { ...model, capabilities: { ...model.capabilities, voices } } : model;
}
