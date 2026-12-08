import { sniffAudio } from "@/lib/audio";
import { env } from "@/lib/env";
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

export const sunoProvider: ModelProvider = {
  name: "suno",

  configured() {
    return Boolean(secret("SUNO_API_KEY"));
  },

  async submit(model, inputs, opts) {
    const m = musicOf(inputs);
    const lyrics = m.instrumental ? "" : (m.lyrics ?? "").trim();
    const seconds = Math.min(SUNO_SECONDS.max, Math.max(SUNO_SECONDS.min, Math.round(m.seconds)));
    // Custom mode takes the brief as the style, sets the length and a title. Songs with vocals but
    // no lyrics use simple mode, where Suno writes the words from the brief (length is its own).
    const body =
      m.instrumental || lyrics
        ? {
            customMode: true,
            instrumental: m.instrumental,
            model: model.endpoint,
            style: m.brief,
            ...(lyrics ? { lyrics } : {}),
            title: (m.title?.trim() || m.brief).slice(0, 80),
            duration: seconds,
          }
        : { customMode: false, instrumental: false, model: model.endpoint, style: m.brief };
    const start = await credits();
    const data = await call<{ taskId?: string }>("/api/v1/generate", {
      method: "POST",
      // The docs list a callback URL as required; polling does the work, the callback only speeds it up.
      body: JSON.stringify({ ...body, callBackUrl: opts.webhookUrl ?? `${env().APP_URL.replace(/\/$/, "")}/api/webhooks/suno` }),
    });
    if (!data?.taskId) throw new Error("Suno didn't return a task id");
    if (start != null) before.set(data.taskId, start);
    return { jobId: data.taskId };
  },

  async check(_model, jobId) {
    const r = await call<Record_>(`/api/v1/generate/record-info?taskId=${encodeURIComponent(jobId)}`);
    const status = r?.status ?? "PENDING";
    if (status === "SUCCESS") return { state: "done" };
    if (FAILED[status]) {
      before.delete(jobId);
      return { state: "failed", error: `${FAILED[status]}${r.errorMessage ? `: ${r.errorMessage}` : ""}` };
    }
    return { state: "pending" };
  },

  async result(_model, jobId) {
    const r = await call<Record_>(`/api/v1/generate/record-info?taskId=${encodeURIComponent(jobId)}`);
    const tracks = (r?.response?.sunoData ?? []).filter((t) => t.audio_url || t.source_audio_url);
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
    const start = before.get(jobId);
    before.delete(jobId);
    const end = start != null ? await credits() : null;
    // Other Suno jobs finishing at the same time can make this read high; it's never below zero.
    const costMicros = start != null && end != null ? Math.max(0, Math.round((start - end) * SUNO_USD_PER_CREDIT * 1_000_000)) : undefined;
    return { outputs, costMicros };
  },
};
