import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Model } from "@/db/schema";
import { audioDurationSeconds } from "@/lib/audio";
import { runClaude } from "@/lib/claude-cli";
import { MICROS } from "@/lib/pricing";
import { refreshSecrets } from "@/lib/secrets";

// Voice-over for animations: Claude writes the narration, ElevenLabs speaks it one line at a time
// (so each line's start and end are known exactly), the animation is then timed to those moments,
// and the voice track is mixed into the recorded video.

export type VoiceLine = { text: string; start: number; end: number; audio: Buffer; contentType: string };

const LEAD_IN = 0.4; // seconds of silence before the first line
const GAP = 0.35; // between lines
const WORDS_PER_SECOND = 2.3;

/** Narration lines for the brief, short enough to be spoken within the video. */
async function writeNarration(brief: string, seconds: number): Promise<string[]> {
  const words = Math.max(6, Math.floor(seconds * WORDS_PER_SECOND * 0.8));
  const system = [
    `You write the voice-over for a ${seconds}-second animated video. It is spoken by one narrator.`,
    `At most ${words} words in total, split into 1–6 short lines; each line is one beat or scene of the video.`,
    "Write in the same language as the brief. No stage directions, speaker names or sound effects.",
    'Reply with JSON only, no code fence: {"lines": ["…", "…"]}',
  ].join("\n");
  const { text } = await runClaude({ prompt: brief, systemPrompt: system, maxTurns: 1, effort: "low" });
  const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  let lines: unknown;
  try {
    lines = (JSON.parse(json) as { lines?: unknown }).lines;
  } catch {
    lines = null;
  }
  const clean = Array.isArray(lines) ? lines.filter((l): l is string => typeof l === "string" && l.trim() !== "").map((l) => l.trim()) : [];
  if (!clean.length) throw new Error("Claude didn't write a voice-over. Try again, or turn sound off.");
  return clean.slice(0, 6);
}

/** The text-to-speech model and voice to use: ElevenLabs direct (your own voices), else ElevenLabs through fal. */
async function narrator(): Promise<{ model: Model; voice: string }> {
  await refreshSecrets(true);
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
  return { audio, contentType: o.contentType, seconds };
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

/**
 * Writes and speaks the narration, and places the lines in time. Lines that wouldn't finish
 * before the end are left out (the first one always stays). Returns the lines and what the speech cost.
 */
export async function makeVoiceOver(brief: string, seconds: number): Promise<{ lines: VoiceLine[]; costMicros: number }> {
  const texts = await writeNarration(brief, seconds);
  const { model, voice } = await narrator();
  const lines: VoiceLine[] = [];
  let costMicros = 0;
  let t = LEAD_IN;
  for (const text of texts) {
    const s = await speak(model, voice, text);
    costMicros += Math.round((text.length / 1000) * model.pricing.usd * MICROS);
    if (lines.length && t + s.seconds > seconds - 0.2) break;
    lines.push({ text, start: t, end: t + s.seconds, audio: s.audio, contentType: s.contentType });
    t += s.seconds + GAP;
  }
  return { lines, costMicros };
}

/** For the animation prompt: when each line is spoken. */
export function voiceOverBrief(lines: VoiceLine[]): string {
  return [
    "This video has a voice-over. Each line and exactly when it is spoken:",
    ...lines.map((l) => `${l.start.toFixed(2)}–${l.end.toFixed(2)} s: “${l.text}”`),
    "Pace the scenes to these times, so what is on screen matches what is being said at that moment.",
  ].join("\n");
}

/** The video with the voice lines mixed in at their times, cut to the video's length. */
export async function mixVoiceOver(video: Buffer, lines: VoiceLine[], seconds: number): Promise<Buffer> {
  const dir = await mkdtemp(path.join(tmpdir(), "gen-mix-"));
  try {
    const v = path.join(dir, "v.mp4");
    await writeFile(v, video);
    const inputs: string[] = ["-i", v];
    const filters: string[] = [];
    for (const [i, l] of lines.entries()) {
      const f = path.join(dir, `l${i}.${l.contentType.includes("wav") ? "wav" : "mp3"}`);
      await writeFile(f, l.audio);
      inputs.push("-i", f);
      filters.push(`[${i + 1}:a]adelay=${Math.round(l.start * 1000)}:all=1[a${i}]`);
    }
    filters.push(`${lines.map((_, i) => `[a${i}]`).join("")}amix=inputs=${lines.length}:normalize=0,apad[aout]`);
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
