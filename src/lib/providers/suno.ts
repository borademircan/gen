import { sniffAudio } from "@/lib/audio";
import { env } from "@/lib/env";
import { SUNO_EST_MICROS } from "@/lib/pricing";
import { secret } from "@/lib/secrets";
import type { ModelProvider, ProviderOutput } from "./types";

// Suno music through sunoapi.org, a third-party gateway (Suno has no public API of its own).
// Docs: docs.sunoapi.org/suno-api/generate-music, …/get-music-generation-details, …/get-remaining-credits
// One request makes two songs; both go to the library and the first goes on the music lane.
// sunoapi.org doesn't publish how many credits a song costs, so the real cost is read from the
// account's credit balance before and after (packages are $5 per 1,000 credits).

export const SUNO_USD_PER_CREDIT = 0.005;
/** Suno's own length limits for the V6 models (seconds). */
export const SUNO_SECONDS = { min: 10, max: 360 } as const;

export type SunoMusic = {
  brief: string;
  seconds: number;
  /** Words to sing; empty with vocals on means Suno writes them. */
  lyrics?: string | null;
  title?: string | null;
  instrumental: boolean;
  /** Simple mode: what the song is about, and Suno writes the rest (lyrics, length). */
  description?: string | null;
  /** "m" or "f": Suno tries, but doesn't promise. */
  vocalGender?: "m" | "f" | null;
};

type Reply<T> = { code?: number; msg?: string; data?: T };
type Track = { audio_url?: string; source_audio_url?: string; title?: string; duration?: number };
type Record_ = {
  status?: string;
  errorMessage?: string | null;
  response?: { sunoData?: Track[] | null } | null;
};

const FAILED: Record<string, string> = {
  CREATE_TASK_FAILED: "Suno couldn't start the song",
  GENERATE_AUDIO_FAILED: "Suno couldn't make the song",
  CALLBACK_EXCEPTION: "Suno reported an error",
  SENSITIVE_WORD_ERROR: "Suno refused the brief or lyrics (blocked words). Reword them",
};

function base() {
  return env().SUNO_BASE_URL.replace(/\/$/, "");
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${base()}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${secret("SUNO_API_KEY") ?? ""}`, "content-type": "application/json" },
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await res.json().catch(() => null)) as Reply<T> | null;
  if (!res.ok || !body || body.code !== 200) {
    const code = body?.code ?? res.status;
    const why = code === 429 ? "not enough credits on your sunoapi.org account" : code === 401 ? "the Suno key was refused" : (body?.msg ?? res.statusText);
    throw new Error(`Suno HTTP ${code}: ${why}`);
  }
  return body.data as T;
}

async function credits(): Promise<number | null> {
  try {
    const n = await call<number>("/api/v1/generate/credit");
    return typeof n === "number" ? n : null;
  } catch {
    return null;
  }
}

// Balance when each job started, kept in the worker's memory (after a restart the estimate is charged).
const before = new Map<string, number>();

function musicOf(inputs: Record<string, unknown>): SunoMusic {
  const m = inputs.music as SunoMusic | undefined;
  if (!m || typeof m.brief !== "string" || !(Number(m.seconds) > 0)) throw new Error("This music job is damaged. Make it again from Studio.");
  return m;
}

/** Asks Suno for a song and returns its task id. */
async function startSong(m: SunoMusic, model: string, webhookUrl?: string): Promise<string> {
  const lyrics = m.instrumental ? "" : (m.lyrics ?? "").trim();
  const seconds = Math.min(SUNO_SECONDS.max, Math.max(SUNO_SECONDS.min, Math.round(m.seconds)));
  // Custom mode takes the brief as the style, sets the length and a title. Songs with vocals but
  // no lyrics use simple mode, where Suno writes the words from the brief (length is its own).
  const body =
    !m.description && (m.instrumental || lyrics)
      ? {
          customMode: true,
          instrumental: m.instrumental,
          model,
          style: m.brief,
          ...(lyrics ? { lyrics } : {}),
          title: (m.title?.trim() || m.brief).slice(0, 80),
          duration: seconds,
          ...(m.vocalGender && !m.instrumental ? { vocalGender: m.vocalGender } : {}),
        }
      : // Simple mode: Suno writes the lyrics and picks the length. The docs list the idea as "prompt" but ask for a style too.
        { customMode: false, instrumental: m.instrumental, model, prompt: (m.instrumental ? "Instrumental, no vocals, no lyrics. " : "") + (m.description || m.brief), style: m.brief };
  const data = await call<{ taskId?: string }>("/api/v1/generate", {
    method: "POST",
    // The docs list a callback URL as required; polling does the work, the callback only speeds it up.
    body: JSON.stringify({ ...body, callBackUrl: webhookUrl ?? `${env().APP_URL.replace(/\/$/, "")}/api/webhooks/suno` }),
  });
  if (!data?.taskId) throw new Error("Suno didn't return a task id");
  return data.taskId;
}

async function record(taskId: string): Promise<Record_> {
  return call<Record_>(`/api/v1/generate/record-info?taskId=${encodeURIComponent(taskId)}`);
}

/** Downloads the finished takes, checking each really is audio. */
async function downloadTracks(r: Record_, max = Infinity): Promise<ProviderOutput[]> {
  const tracks = (r?.response?.sunoData ?? []).filter((t) => t.audio_url || t.source_audio_url).slice(0, max);
  if (!tracks.length) throw new Error("Suno finished but returned no songs");
  const outputs: ProviderOutput[] = [];
  for (const t of tracks) {
    const res = await fetch((t.audio_url || t.source_audio_url)!, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`Couldn't download the song (HTTP ${res.status})`);
    const data = Buffer.from(await res.arrayBuffer());
    // Trust the bytes, not the label: anything that isn't MP3 or WAV is an error page.
    const kind = sniffAudio(data);
    if (!kind) throw new Error("Suno's download wasn't an audio file");
    outputs.push({ data, contentType: kind.contentType, ...(t.duration ? { durationS: Math.round(t.duration) } : {}) });
  }
  return outputs;
}

const usdMicros = (credits: number) => Math.max(0, Math.round(credits * SUNO_USD_PER_CREDIT * 1_000_000));

/**
 * One instrumental, made and waited for (Animation's background music). Returns the first take and
 * what the credits dropped by (the estimate if the balance can't be read), or why it failed.
 */
export async function makeSunoSong(brief: string, seconds: number, signal?: AbortSignal): Promise<{ audio: Buffer; contentType: string; costMicros: number } | { error: string }> {
  if (!secret("SUNO_API_KEY")) return { error: "there's no Suno key (Keys page)" };
  try {
    const start = await credits();
    const taskId = await startSong({ brief, seconds, instrumental: true }, "V6");
    const deadline = Date.now() + 8 * 60_000;
    for (;;) {
      if (signal?.aborted) throw new Error("Cancelled");
      if (Date.now() > deadline) throw new Error("Suno took longer than 8 minutes");
      await new Promise((r) => setTimeout(r, 5000));
      const r = await record(taskId);
      const status = r?.status ?? "PENDING";
      if (FAILED[status]) throw new Error(`${FAILED[status]}${r.errorMessage ? `: ${r.errorMessage}` : ""}`);
      if (status !== "SUCCESS") continue;
      const [take] = await downloadTracks(r, 1);
      const end = start != null ? await credits() : null;
      return { audio: take.data!, contentType: take.contentType, costMicros: start != null && end != null ? usdMicros(start - end) : SUNO_EST_MICROS };
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.warn(`[suno] song failed: ${message}`);
    return { error: /not enough credits/.test(message) ? "your sunoapi.org credits are used up" : `Suno couldn't make it (${message.slice(0, 160)})` };
  }
}

export const sunoProvider: ModelProvider = {
  name: "suno",

  configured() {
    return Boolean(secret("SUNO_API_KEY"));
  },

  async submit(model, inputs, opts) {
    const start = await credits();
    const taskId = await startSong(musicOf(inputs), model.endpoint, opts.webhookUrl);
    if (start != null) before.set(taskId, start);
    return { jobId: taskId };
  },

  async check(_model, jobId) {
    const r = await record(jobId);
    const status = r?.status ?? "PENDING";
    if (status === "SUCCESS") return { state: "done" };
    if (FAILED[status]) {
      before.delete(jobId);
      return { state: "failed", error: `${FAILED[status]}${r.errorMessage ? `: ${r.errorMessage}` : ""}` };
    }
    return { state: "pending" };
  },

  async result(_model, jobId) {
    const outputs = await downloadTracks(await record(jobId));
    const start = before.get(jobId);
    before.delete(jobId);
    const end = start != null ? await credits() : null;
    // Other Suno jobs finishing at the same time can make this read high; it's never below zero.
    return { outputs, costMicros: start != null && end != null ? usdMicros(start - end) : undefined };
  },
};
