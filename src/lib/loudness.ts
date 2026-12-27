import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

// Speech comes back from some voices (cloned ones above all) far quieter than everything it's mixed
// with. A quiet track is raised to a normal speech level before it's saved, so talking clips and
// Studio voice-overs get it too. Tracks that are already loud enough are left exactly as they were.

const TARGET_LUFS = -16; // the usual level for speech online
const TOLERANCE_LU = 1.5; // closer than this isn't worth re-encoding
const MAX_GAIN_DB = 30; // past this it's mostly silence, and only the noise would get louder
const PEAK = 0.84; // -1.5 dBFS

/** How many dB to raise a track measured at `lufs`; 0 = leave it alone. */
export function speechGainDb(lufs: number): number {
  if (!Number.isFinite(lufs)) return 0; // silent, or too short to measure
  const gain = TARGET_LUFS - lufs;
  return gain <= TOLERANCE_LU || gain > MAX_GAIN_DB ? 0 : Math.round(gain * 10) / 10;
}

/** Where a finished video's sound is brought to: the level YouTube, Instagram, TikTok and Spotify play at. */
export const RENDER_LUFS = -14;
/** The finished video's peaks stay under this (−1 dBFS), so the gain never makes it distort. */
export const RENDER_PEAK = 0.89;

/**
 * How many dB to move a finished video's sound measured at `lufs` to RENDER_LUFS, up or down; 0 to
 * leave it (close enough, silent, or so quiet it's mostly noise). Raising is capped at 30 dB.
 */
export function renderGainDb(lufs: number): number {
  if (!Number.isFinite(lufs) || lufs < -60) return 0;
  const gain = Math.min(30, RENDER_LUFS - lufs);
  return Math.abs(gain) < 0.5 ? 0 : Math.round(gain * 10) / 10;
}

/** The integrated loudness in ffmpeg's ebur128 summary (the last "I:" line); NaN when there's none. */
export function parseLufs(log: string): number {
  return Number.parseFloat([...log.matchAll(/\bI:\s+(-?[\d.]+|-inf)\s+LUFS/g)].at(-1)?.[1] ?? "");
}

function ffmpeg(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn("ffmpeg", ["-hide_banner", "-nostdin", "-y", ...args], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve(err) : reject(new Error(`ffmpeg failed: ${err.trim().slice(-300)}`))));
  });
}

/** The speech at a normal level, in the same format. The original comes back if it's fine, or can't be changed. */
export async function levelSpeech(data: Buffer, contentType: string): Promise<Buffer> {
  const wav = contentType.includes("wav");
  if (!wav && !/mpeg|mp3/.test(contentType)) return data;
  const dir = await mkdtemp(path.join(tmpdir(), "gen-level-"));
  try {
    const input = path.join(dir, "in");
    const out = path.join(dir, wav ? "out.wav" : "out.mp3");
    await writeFile(input, data);
    const gain = speechGainDb(parseLufs(await ffmpeg(["-i", input, "-map", "0:a:0", "-af", "ebur128", "-f", "null", "-"])));
    if (!gain) return data;
    // The limiter catches the few peaks the gain would push into distortion.
    await ffmpeg(["-v", "error", "-i", input, "-map", "0:a:0", "-af", `volume=${gain}dB,alimiter=limit=${PEAK}:level=0:latency=1`, ...(wav ? ["-c:a", "pcm_s16le"] : ["-c:a", "libmp3lame", "-b:a", "192k"]), out]);
    const levelled = await readFile(out);
    return levelled.length ? levelled : data;
  } catch (e) {
    console.warn("[loudness] kept the track as it came:", e instanceof Error ? e.message : e);
    return data;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
