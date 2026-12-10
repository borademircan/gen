import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Model } from "@/db/schema";
import { audioDurationSeconds } from "@/lib/audio";
import { runClaude } from "@/lib/claude-cli";
import { levelSpeech } from "@/lib/loudness";
import { MICROS } from "@/lib/pricing";
import { refreshSecrets, secret } from "@/lib/secrets";
import { makeSunoSong } from "@/lib/providers/suno";
import { readObject } from "@/lib/storage";

// Soundtrack for animations: Claude writes the narration and a music brief, ElevenLabs speaks the
// narration one line at a time (so each line's start and end are known exactly) and composes an
// instrumental bed through fal; the animation is timed to the lines, and both are mixed into the video.

export type VoiceLine = { text: string; start: number; end: number; audio: Buffer; contentType: string };

const LEAD_IN = 0.4; // seconds of silence before the first line
const GAP = 0.35; // between lines
const WORDS_PER_SECOND = 2.3;
const MUSIC_VOLUME = 0.18; // under the voice
const MUSIC_ALONE_VOLUME = 0.8; // music only
// fal's price for ElevenLabs Music: $0.60 per minute of output, rounded up to whole minutes.
const MUSIC_USD_PER_MINUTE = 0.6;

const maxLines = (seconds: number) => Math.min(12, Math.max(2, Math.ceil(seconds / 5)));

export type SoundParts = { voice: boolean; music: boolean };

const MUSIC_ASK = "describe instrumental background music that suits the video, in English, in one sentence: genre, mood, instruments, tempo. No lyrics, no artist names.";

/**
 * Narration lines short enough to be spoken within the video, and a brief for the background music
 * (each only when that part is on). Your own script's lines are used as they are.
 */
async function writeNarration(brief: string, seconds: number, script: string | null | undefined, parts: SoundParts): Promise<{ lines: string[]; music: string }> {
  const words = Math.max(6, Math.floor(seconds * WORDS_PER_SECOND * 0.8));
  const own = parts.voice ? (script?.split("\n").map((l) => l.trim()).filter(Boolean) ?? []) : [];
  const writeLines = parts.voice && !own.length;
  let lines: unknown = own;
  let music: unknown;
  if (writeLines || parts.music) {
    const system = writeLines
      ? [
          `You write the voice-over for a ${seconds}-second animated video. It is spoken by one narrator.`,
          `At most ${words} words in total, split into 1–${maxLines(seconds)} short lines; each line is one beat or scene of the video.`,
          "Write in the same language as the brief. No stage directions, speaker names or sound effects.",
          ...(parts.music ? [`Also ${MUSIC_ASK}`] : []),
          `Reply with JSON only, no code fence: {"lines": ["…", "…"]${parts.music ? ', "music": "…"' : ""}}`,
        ]
      : [
          `For a ${seconds}-second animated video made from the brief, ${MUSIC_ASK}`,
          ...(own.length ? [`The video's voice-over says: ${JSON.stringify(own.join(" "))}`] : []),
          'Reply with JSON only, no code fence: {"music": "…"}',
        ];
    const { text } = await runClaude({ prompt: brief, systemPrompt: system.join("\n"), maxTurns: 1, effort: "low" });
    try {
      const out = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) as { lines?: unknown; music?: unknown };
      if (writeLines) lines = out.lines;
      music = out.music;
    } catch {
      if (writeLines) lines = null;
    }
  }
  const clean = Array.isArray(lines) ? lines.filter((l): l is string => typeof l === "string" && l.trim() !== "").map((l) => l.trim()) : [];
  if (parts.voice && !clean.length) throw new Error("Claude didn't write a voice-over. Try again, or turn the voice off.");
  return {
    // Your own lines are all kept here; any that won't fit in the video are dropped when they're placed.
    lines: own.length ? clean : clean.slice(0, maxLines(seconds)),
    music: typeof music === "string" && music.trim() ? music.trim() : "Calm, modern instrumental underscore",
  };
}

export type MadeMusic = { audio: Buffer; contentType: string; costMicros: number };

/** Why fal didn't make the music, in words the person can act on. */
function musicFailure(message: string): string {
  if (/exhausted balance/i.test(message)) return "your fal balance is used up (top it up at fal.ai/dashboard/billing)";
  if (/HTTP 401|HTTP 403/.test(message)) return `fal refused the request (${message.slice(0, 160)})`;
  return `fal couldn't make it (${message.slice(0, 160)})`;
}

/** Instrumental music the length of the video (ElevenLabs Music through fal), or why it couldn't be made. */
export async function makeMusic(brief: string, seconds: number): Promise<MadeMusic | { error: string }> {
  const key = secret("FAL_KEY");
  if (!key) return { error: "there's no fal key (Keys page)" };
  try {
    const res = await fetch("https://fal.run/fal-ai/elevenlabs/music", {
      method: "POST",
      headers: { authorization: `Key ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ prompt: brief, music_length_ms: Math.max(3000, Math.round(seconds * 1000)), force_instrumental: true }),
      signal: AbortSignal.timeout(5 * 60_000),
    });
    if (!res.ok) throw new Error(`fal HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const out = (await res.json()) as { audio?: { url?: string; content_type?: string } };
    if (!out.audio?.url) throw new Error("no audio in the reply");
    const file = await fetch(out.audio.url, { signal: AbortSignal.timeout(60_000) });
    if (!file.ok) throw new Error(`download HTTP ${file.status}`);
    return {
      audio: Buffer.from(await file.arrayBuffer()),
      contentType: out.audio.content_type ?? "audio/mpeg",
      costMicros: Math.round(Math.ceil(seconds / 60) * MUSIC_USD_PER_MINUTE * MICROS),
    };
  } catch (e) {
    // The caller decides: a video with a voice is still worth having, and says the music is missing.
    const message = e instanceof Error ? e.message : String(e);
    console.warn(`[animation] background music failed: ${message}`);
    return { error: musicFailure(message) };
  }
}

/**
 * The text-to-speech model and voice to use: the one picked, else ElevenLabs direct (your own
 * voices) with "George", else ElevenLabs through fal.
 */
async function narrator(picked?: { voiceModelId?: string; voice?: string }): Promise<{ model: Model; voice: string }> {
  await refreshSecrets(true);
  if (picked?.voiceModelId && picked.voice) {
    const [m] = await db().select().from(schema.models).where(eq(schema.models.id, picked.voiceModelId));
    if (!m || !m.enabled || m.kind !== "tts") throw new Error("The voice you picked is no longer available. Pick another one.");
    return { model: m, voice: picked.voice };
  }
  const { getProvider } = await import("@/lib/providers");
  const rows = await db().select().from(schema.models).where(inArray(schema.models.id, ["eleven-v4", "elevenlabs-turbo"]));
  const direct = rows.find((m) => m.id === "eleven-v4" && m.enabled);
  if (direct && getProvider("elevenlabs").configured()) {
    const { elevenVoices } = await import("@/lib/providers/elevenlabs");
    const voices = await elevenVoices();
    const v = voices.find((x) => /^George\b/.test(x.label)) ?? voices[0];
    if (v) return { model: direct, voice: v.id };
  }
  const viaFal = rows.find((m) => m.id === "elevenlabs-turbo" && m.enabled);
  if (viaFal && getProvider("fal").configured()) return { model: viaFal, voice: "George" };
  throw new Error("Voice-over needs an ElevenLabs or fal API key. An owner can add one on the Keys page, or turn sound off.");
}

async function speak(model: Model, voice: string, text: string): Promise<{ audio: Buffer; contentType: string; seconds: number }> {
  const { getProvider } = await import("@/lib/providers");
  const p = getProvider(model.provider);
  const inputs = { text, voice, speed: 1 };
  const { jobId } = await p.submit(model, inputs, {});
  for (let i = 0; ; i++) {
    const c = await p.check(model, jobId, inputs);
    if (c.state === "done") break;
    if (c.state === "failed") throw new Error(`Voice-over failed: ${c.error}`);
    if (i >= 120) throw new Error("Voice-over timed out");
    await new Promise((r) => setTimeout(r, 1000));
  }
  const o = (await p.result(model, jobId, inputs)).outputs[0];
  if (!o) throw new Error("Voice-over failed: no audio");
  let audio = o.data;
  if (!audio) {
    const res = await fetch(o.url!);
    if (!res.ok) throw new Error(`Voice-over download failed: HTTP ${res.status}`);
    audio = Buffer.from(await res.arrayBuffer());
  }
  const seconds = audioDurationSeconds(audio, o.contentType) ?? (await probeSeconds(audio));
  return { audio: await levelSpeech(audio, o.contentType), contentType: o.contentType, seconds };
}

async function probeSeconds(audio: Buffer): Promise<number> {
  const dir = await mkdtemp(path.join(tmpdir(), "gen-vo-"));
  try {
    const f = path.join(dir, "a");
    await writeFile(f, audio);
    const p = spawn("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]);
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    await once(p, "close");
    const s = Number(out.trim());
    if (!Number.isFinite(s) || s <= 0) throw new Error("Couldn't measure the voice-over");
    return s;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export type Music = { audio: Buffer; contentType: string };

/**
 * The parts of the soundtrack that are on: the narration, spoken and placed in time (lines that
 * wouldn't finish before the end are left out; the first one always stays), and the background music.
 * Returns the lines (empty without a voice), the music (null when off, or if it couldn't be made
 * alongside a voice) and what both cost.
 */
export type SoundOptions = {
  script?: string | null;
  parts: SoundParts;
  voiceModelId?: string;
  voice?: string;
  /** Your own recordings, used as they are instead of generated speech or music. */
  voiceAssetId?: string;
  musicAssetId?: string;
  /** Who makes the background music: ElevenLabs through fal (default) or Suno. */
  musicEngine?: "elevenlabs" | "suno";
};

async function storedAudio(id: string): Promise<{ audio: Buffer; contentType: string; durationS: number | null }> {
  const [a] = await db().select().from(schema.assets).where(eq(schema.assets.id, id));
  if (!a || a.type !== "audio") throw new Error("An uploaded sound track is missing. Upload it again.");
  return { audio: await readObject(a.storageKey), contentType: a.contentType, durationS: a.durationS };
}

export async function makeVoiceOver(brief: string, seconds: number, o: SoundOptions): Promise<{ lines: VoiceLine[]; music: Music | null; costMicros: number; musicError?: string }> {
  const ownVoice = o.parts.voice && o.voiceAssetId ? await storedAudio(o.voiceAssetId) : null;
  const ownMusic = o.parts.music && o.musicAssetId ? await storedAudio(o.musicAssetId) : null;
  // Claude writes only what isn't supplied: no lines over a recorded voice-over, no music brief for your own music.
  const { lines: texts, music: musicBrief } = await writeNarration(brief, seconds, ownVoice ? o.script || "(recorded voice-over)" : o.script, {
    voice: o.parts.voice,
    music: o.parts.music && !ownMusic,
  });
  const musicJob = ownMusic ? Promise.resolve({ ...ownMusic, costMicros: 0 }) : o.parts.music ? (o.musicEngine === "suno" ? makeSunoSong(musicBrief, seconds) : makeMusic(musicBrief, seconds)) : Promise.resolve(null);
  const lines: VoiceLine[] = [];
  let costMicros = 0;
  let t = LEAD_IN;
  if (ownVoice) {
    const len = ownVoice.durationS ?? audioDurationSeconds(ownVoice.audio, ownVoice.contentType) ?? (await probeSeconds(ownVoice.audio));
    // One line for the whole recording; your script, if any, tells the animation what it says.
    lines.push({ text: o.script?.split("\n").map((l) => l.trim()).filter(Boolean).join(" ") ?? "", start: t, end: Math.min(seconds, t + len), audio: ownVoice.audio, contentType: ownVoice.contentType });
  }
  const speaker = !ownVoice && texts.length ? await narrator(o) : null;
  for (const text of texts) {
    if (!speaker) break;
    const { model, voice } = speaker;
    const s = await speak(model, voice, text);
    costMicros += Math.round((text.length / 1000) * model.pricing.usd * MICROS);
    if (lines.length && t + s.seconds > seconds - 0.2) break;
    lines.push({ text, start: t, end: t + s.seconds, audio: s.audio, contentType: s.contentType });
    t += s.seconds + GAP;
  }
  const made = await musicJob;
  const music = made && !("error" in made) ? made : null;
  const musicError = made && "error" in made ? made.error : undefined;
  // With music only, the music is the whole soundtrack, so the job fails without it.
  if (!lines.length && !music) throw new Error(`Couldn't make the background music: ${musicError ?? "no music was made"}. Try again, or turn the voice on.`);
  return { lines, music: music && { audio: music.audio, contentType: music.contentType }, costMicros: costMicros + (music?.costMicros ?? 0), ...(musicError ? { musicError } : {}) };
}

/** For the animation prompt: when each line is spoken. */
export function voiceOverBrief(lines: VoiceLine[]): string {
  return [
    "This video has a voice-over. Each line and exactly when it is spoken:",
    ...lines.map((l) => `${l.start.toFixed(2)}–${l.end.toFixed(2)} s: ${l.text ? `“${l.text}”` : "(a recorded voice-over; its words aren't known)"}`),
    "Pace the scenes to these times, so what is on screen matches what is being said at that moment.",
  ].join("\n");
}

const ext = (contentType: string) => (contentType.includes("wav") ? "wav" : "mp3");

/**
 * The video with the voice lines mixed in at their times and the music under them, cut to the
 * video's length. Music shorter than the video loops.
 */
export async function mixVoiceOver(video: Buffer, lines: VoiceLine[], music: Music | null, seconds: number): Promise<Buffer> {
  const dir = await mkdtemp(path.join(tmpdir(), "gen-mix-"));
  try {
    const v = path.join(dir, "v.mp4");
    await writeFile(v, video);
    const inputs: string[] = ["-i", v];
    const filters: string[] = [];
    for (const [i, l] of lines.entries()) {
      const f = path.join(dir, `l${i}.${ext(l.contentType)}`);
      await writeFile(f, l.audio);
      inputs.push("-i", f);
      filters.push(`[${i + 1}:a]adelay=${Math.round(l.start * 1000)}:all=1[a${i}]`);
    }
    const parts = lines.map((_, i) => `[a${i}]`);
    if (music) {
      const f = path.join(dir, `music.${ext(music.contentType)}`);
      await writeFile(f, music.audio);
      inputs.push("-stream_loop", "-1", "-i", f);
      const fade = Math.max(0, seconds - 1.5).toFixed(2);
      filters.push(`[${lines.length + 1}:a]volume=${lines.length ? MUSIC_VOLUME : MUSIC_ALONE_VOLUME},afade=t=out:st=${fade}:d=1.5[m]`);
      parts.push("[m]");
    }
    filters.push(`${parts.join("")}amix=inputs=${parts.length}:normalize=0,apad[aout]`);
    const out = path.join(dir, "out.mp4");
    const p = spawn("ffmpeg", ["-y", "-v", "error", ...inputs, "-filter_complex", filters.join(";"), "-map", "0:v", "-map", "[aout]",
      "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-t", String(seconds), "-movflags", "+faststart", out], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d) => (err += d));
    const [code] = await once(p, "close");
    if (code !== 0) throw new Error(`Mixing the voice-over failed: ${err.trim().slice(-300)}`);
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
