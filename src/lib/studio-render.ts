import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { renderTransparentFrames, snapshotHtml } from "@/lib/animation/render";
import { effectCorners, FPS, outputSize, overlap, sceneCuts, titleCardHtml, totalLength, xfadeName, type Scene, type Timeline } from "@/lib/studio-timeline";
import { laneLevels, laneVolumeFilter } from "@/lib/studio-sound";
import { parseLufs, RENDER_PEAK, renderGainDb } from "@/lib/loudness";

// Renders a Studio timeline to MP4 with ffmpeg: every scene is scaled to the output size (fitted,
// with black bars where the shape differs), given a sound track (its own, or silence), then joined
// pairwise with an xfade/acrossfade (or a plain concat for a cut). Title cards are drawn to a PNG
// in the headless browser first, so they look the same as in the editor. An image's camera move
// (Ken Burns, zoom, pan) is a perspective warp per frame, sampled below a pixel. Voice-overs,
// music and sound effects are then mixed over the joined sound, each at its place, volume and fades. Overlays (animated HTML
// with a see-through background) are recorded to PNG frames and laid over the picture. Runs in the worker.

export type StudioMedia = Map<string, { data: Buffer; contentType: string }>;

function run(cmd: string, args: string[], signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    const stop = () => p.kill("SIGKILL");
    signal?.addEventListener("abort", stop);
    p.on("error", reject);
    p.on("close", (code) => {
      signal?.removeEventListener("abort", stop);
      if (signal?.aborted) reject(new Error("Cancelled"));
      else if (code === 0) resolve(out);
      // ffmpeg names the cause first; the lines after it are the shutdown that follows.
      else reject(new Error(`${cmd} failed: ${err.trim().split("\n").slice(0, 4).join(" | ").slice(0, 600)}`));
    });
  });
}

/** How long a video or audio file runs (seconds), read with ffprobe; null when it can't be read. */
export async function probeSeconds(data: Buffer, signal?: AbortSignal): Promise<number | null> {
  const dir = await mkdtemp(path.join(tmpdir(), "gen-probe-"));
  try {
    const file = path.join(dir, "media");
    await writeFile(file, data);
    const out = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], signal);
    const s = Number.parseFloat(out.trim());
    return Number.isFinite(s) && s > 0 ? s : null;
  } catch {
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function hasAudio(file: string): Promise<boolean> {
  const out = await run("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", file]);
  return out.trim().length > 0;
}

const n = (v: number) => v.toFixed(3);
const fitTo = (W: number, H: number) => `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1`;

/** An image's camera move (after it's fitted to W×H), at progress `p`: a number, or an expression per frame. */
function effectFilter(s: Scene, W: number, H: number, p: string): string {
  if (s.type !== "image" || !s.effect) return "";
  const c = effectCorners(s.effect, p, W, H);
  const corners = Object.entries(c).map(([k, v]) => `${k}='${v}'`).join(":");
  return `,perspective=${corners}:sense=source:interpolation=cubic${p.includes("in") ? ":eval=frame" : ""}`;
}

/** One frame of a scene as it renders (W×H PNG): its first, or its last (a short clip holds its last frame). */
async function sceneStill(s: Scene, which: "first" | "last", W: number, H: number, media: StudioMedia, work: string, tag: string, signal?: AbortSignal): Promise<Buffer> {
  if (s.type === "gen") throw new Error("That scene is still being generated");
  if (s.type === "text") return snapshotHtml(titleCardHtml(s, W, H), W, H);
  const out = path.join(work, `${tag}.png`);
  if (s.type === "color") {
    await run("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=0x${s.color.slice(1)}:s=${W}x${H}`, "-frames:v", "1", out], signal);
    return readFile(out);
  }
  const m = media.get(s.assetId);
  if (!m) throw new Error(`The ${s.type} "${s.name}" is no longer in the library`);
  const file = path.join(work, `${tag}-in`);
  await writeFile(file, m.data);
  if (s.type === "image" || which === "first") {
    const seek = s.type === "video" ? ["-ss", n(s.inS)] : [];
    await run("ffmpeg", ["-y", "-v", "error", ...seek, "-i", file, "-vf", fitTo(W, H) + effectFilter(s, W, H, which === "first" ? "0" : "1"), "-frames:v", "1", out], signal);
  } else {
    // Play the scene's part of the clip (holding its last frame if it's short) and keep the final frame.
    const d = n(s.d);
    await run(
      "ffmpeg",
      ["-y", "-v", "error", "-ss", n(s.inS), "-t", d, "-i", file, "-vf", `${fitTo(W, H)},fps=${FPS},tpad=stop_mode=clone:stop_duration=${d},trim=duration=${d}`, "-an", "-update", "1", out],
      signal,
    );
  }
  return readFile(out);
}

/** The last frame of `before` and the first frame of `after`, at the project's size: the ends of a scene made to go between them. */
export async function bridgeFrames(
  t: Pick<Timeline, "ratio" | "resolution">,
  before: Scene,
  after: Scene,
  media: StudioMedia,
  signal?: AbortSignal,
): Promise<{ frames: [Buffer, Buffer]; width: number; height: number }> {
  const [W, H] = outputSize(t);
  const work = await mkdtemp(path.join(tmpdir(), "gen-studio-frames-"));
  try {
    const a = await sceneStill(before, "last", W, H, media, work, "a", signal);
    const b = await sceneStill(after, "first", W, H, media, work, "b", signal);
    return { frames: [a, b], width: W, height: H };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export async function renderStudio(
  t: Timeline,
  media: StudioMedia,
  signal?: AbortSignal,
): Promise<{ video: Buffer; seconds: number; width: number; height: number }> {
  if (!t.scenes.length) throw new Error("Add at least one scene before rendering");
  const [W, H] = outputSize(t);
  const work = await mkdtemp(path.join(tmpdir(), "gen-studio-"));
  try {
    const args: string[] = ["-y", "-v", "error"];
    const filters: string[] = [];
    let input = 0;
    const fit = `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${FPS},format=yuv420p`;
    const audio = `aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo`;

    for (const [i, s] of t.scenes.entries()) {
      if (signal?.aborted) throw new Error("Cancelled");
      const d = n(s.d);
      let a: number | null = null;
      if (s.type === "gen") throw new Error(`Scene ${i + 1} is still being generated`);
      if (s.type === "video") {
        const m = media.get(s.assetId);
        if (!m) throw new Error(`Scene ${i + 1}'s video is no longer in the library`);
        const file = path.join(work, `in-${i}.mp4`);
        await writeFile(file, m.data);
        args.push("-ss", n(s.inS), "-t", d, "-i", file);
        const v = input++;
        if (await hasAudio(file)) a = v;
        // A clip shorter than its scene holds its last frame.
        filters.push(`[${v}:v]${fit},tpad=stop_mode=clone:stop_duration=${d},trim=duration=${d},setpts=PTS-STARTPTS[v${i}]`);
      } else if (s.type === "image" || s.type === "text") {
        let file: string;
        if (s.type === "image") {
          const m = media.get(s.assetId);
          if (!m) throw new Error(`Scene ${i + 1}'s image is no longer in the library`);
          file = path.join(work, `in-${i}.img`);
          await writeFile(file, m.data);
        } else {
          file = path.join(work, `title-${i}.png`);
          await writeFile(file, await snapshotHtml(titleCardHtml(s, W, H), W, H));
        }
        args.push("-loop", "1", "-framerate", String(FPS), "-t", d, "-i", file);
        const v = input++;
        // `in` counts frames from 0, so the move ends on the scene's last frame.
        const move = effectFilter(s, W, H, `in/${Math.max(1, Math.round(s.d * FPS) - 1)}`);
        filters.push(`[${v}:v]${fit}${move},trim=duration=${d},setpts=PTS-STARTPTS[v${i}]`);
      } else {
        args.push("-f", "lavfi", "-t", d, "-i", `color=c=0x${s.color.slice(1)}:s=${W}x${H}:r=${FPS}`);
        const v = input++;
        filters.push(`[${v}:v]setsar=1,format=yuv420p,trim=duration=${d},setpts=PTS-STARTPTS[v${i}]`);
      }
      if (a == null) {
        args.push("-f", "lavfi", "-t", d, "-i", "anullsrc=r=48000:cl=stereo");
        a = input++;
      }
      // A clip's own sound at its volume.
      const gain = s.type === "video" ? (s.volume ?? 1) : 1;
      filters.push(`[${a}:a]${audio}${gain !== 1 ? `,volume=${gain.toFixed(3)}` : ""},apad,atrim=duration=${d},asetpts=PTS-STARTPTS[a${i}]`);
    }

    // Join scene by scene; `len` is how long the joined part is so far.
    let cv = "v0";
    let ca = "a0";
    let len = t.scenes[0].d;
    for (let i = 0; i + 1 < t.scenes.length; i++) {
      const next = i + 1;
      const o = overlap(t, i);
      const kind = xfadeName(t.transitions[i].name);
      const nv = `jv${next}`;
      const na = `ja${next}`;
      if (!kind || o <= 0) {
        // concat changes the timebase; xfade after it needs both inputs on the same one.
        filters.push(`[${cv}][v${next}]concat=n=2:v=1:a=0,settb=1/${FPS}[${nv}]`, `[${ca}][a${next}]concat=n=2:v=0:a=1[${na}]`);
        len += t.scenes[next].d;
      } else {
        filters.push(
          `[${cv}][v${next}]xfade=transition=${kind}:duration=${n(o)}:offset=${n(len - o)}[${nv}]`,
          `[${ca}][a${next}]acrossfade=d=${n(o)}[${na}]`,
        );
        len += t.scenes[next].d - o;
      }
      cv = nv;
      ca = na;
    }

    // Overlays: each page recorded as see-through frames, shifted to its start and laid over the
    // joined picture (cut at the end of the video).
    for (const [k, ov] of t.overlays.entries()) {
      if (ov.start >= len) continue;
      if (signal?.aborted) throw new Error("Cancelled");
      const dir = path.join(work, `overlay-${k}`);
      await mkdir(dir);
      const d = Math.min(ov.d, len - ov.start);
      await renderTransparentFrames({ html: ov.html, width: W, height: H, durationS: d, fps: FPS, dir, signal });
      args.push("-framerate", String(FPS), "-i", path.join(dir, "f-%05d.png"));
      const nv = `ov${k}`;
      filters.push(
        `[${input++}:v]format=rgba,setpts=PTS-STARTPTS+${n(ov.start)}/TB[o${k}]`,
        // overlay shows the first frame before it's due, so it's switched on only for its span.
        `[${cv}][o${k}]overlay=eof_action=pass:repeatlast=0:enable='between(t,${n(ov.start)},${n(ov.start + d)})',format=yuv420p[${nv}]`,
      );
      cv = nv;
    }

    // Sounds: each trimmed, faded and delayed to its place, then mixed over the scenes' own sound
    // (which sets the length; a sound running past the end is cut there).
    const mix: string[] = [];
    const lanes = { voice: laneLevels(t, "voice"), music: laneLevels(t, "music"), effect: laneLevels(t, "effect") };
    for (const [k, snd] of t.sounds.entries()) {
      if (!snd.assetId || snd.start >= len) continue;
      const m = media.get(snd.assetId);
      if (!m) throw new Error(`The sound "${snd.name}" is no longer in the library`);
      const file = path.join(work, `sound-${k}`);
      await writeFile(file, m.data);
      args.push("-ss", n(snd.inS), "-t", n(snd.d), "-i", file);
      const fi = Math.min(snd.fadeIn, snd.d);
      const fo = Math.min(snd.fadeOut, snd.d);
      const ms = Math.round(snd.start * 1000);
      filters.push(
        [
          `[${input++}:a]${audio}`,
          "asetpts=PTS-STARTPTS",
          laneVolumeFilter(lanes[snd.kind], snd.start, snd.volume),
          ...(fi > 0 ? [`afade=t=in:st=0:d=${n(fi)}`] : []),
          ...(fo > 0 ? [`afade=t=out:st=${n(Math.max(0, snd.d - fo))}:d=${n(fo)}`] : []),
          ...(ms > 0 ? [`adelay=${ms}:all=1`] : []),
        ].join(",") + `[s${k}]`,
      );
      mix.push(`[s${k}]`);
    }
    if (mix.length) {
      filters.push(`[${ca}]${mix.join("")}amix=inputs=${mix.length + 1}:duration=first:dropout_transition=0:normalize=0[mix]`);
      ca = "mix";
    }

    const out = path.join(work, "out.mp4");
    args.push(
      "-filter_complex", filters.join(";"),
      "-map", `[${cv}]`, "-map", `[${ca}]`,
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", String(FPS),
      "-c:a", "aac", "-b:a", "160k",
      "-t", n(len), "-movflags", "+faststart", out,
    );
    await run("ffmpeg", args, signal);
    return { video: await readFile(await atRenderLoudness(out, work, signal)), seconds: totalLength(t), width: W, height: H };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/**
 * The finished video with its sound at the level platforms play (RENDER_LUFS), up or down as one
 * gain, so the mix keeps its balance; a limiter keeps the peaks under RENDER_PEAK. Quiet sources
 * (cloned voices, uploads, talking clips) otherwise leave a whole video far too quiet. The picture
 * is copied as it is. Returns the file to use (the same one when it's already at the level).
 */
async function atRenderLoudness(file: string, work: string, signal?: AbortSignal): Promise<string> {
  let gain = 0;
  try {
    // ebur128 writes its summary to stderr, which `run` only returns on failure: measure through a null output and read the log.
    const log = await new Promise<string>((resolve, reject) => {
      const p = spawn("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-map", "0:a:0", "-af", "ebur128", "-f", "null", "-"], { stdio: ["ignore", "ignore", "pipe"] });
      let err = "";
      p.stderr.on("data", (d) => (err += d));
      const stop = () => p.kill("SIGKILL");
      signal?.addEventListener("abort", stop);
      p.on("error", reject);
      p.on("close", (code) => {
        signal?.removeEventListener("abort", stop);
        if (signal?.aborted) reject(new Error("Cancelled"));
        else if (code === 0) resolve(err);
        else reject(new Error("couldn't measure the sound"));
      });
    });
    gain = renderGainDb(parseLufs(log));
  } catch (e) {
    if (signal?.aborted) throw e;
    console.warn(`[studio] kept the sound as mixed: ${e instanceof Error ? e.message : e}`);
    return file;
  }
  if (!gain) return file;
  const out = path.join(work, "out-level.mp4");
  // prettier-ignore
  await run("ffmpeg", [
    "-y", "-v", "error", "-i", file, "-map", "0:v:0", "-map", "0:a:0", "-c:v", "copy",
    "-af", `volume=${gain}dB,alimiter=limit=${RENDER_PEAK}:level=0:latency=1`,
    "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", out,
  ], signal);
  return out;
}

/**
 * A rendered video cut into one clip per scene (lib/studio-timeline sceneCuts), in order: the
 * slides of a video carousel. Voice-overs, music and overlays stay exactly where they were in
 * the whole video. Each clip is encoded again, so the cuts land on the frame.
 */
export async function splitScenes(video: Buffer, t: Timeline, signal?: AbortSignal): Promise<{ video: Buffer; seconds: number }[]> {
  const work = await mkdtemp(path.join(tmpdir(), "gen-split-"));
  try {
    const whole = path.join(work, "whole.mp4");
    await writeFile(whole, video);
    const out: { video: Buffer; seconds: number }[] = [];
    for (const [i, c] of sceneCuts(t).entries()) {
      if (signal?.aborted) throw new Error("Cancelled");
      const file = path.join(work, `scene-${i}.mp4`);
      // prettier-ignore
      await run("ffmpeg", [
        "-y", "-v", "error", "-ss", n(c.start), "-i", whole, "-t", n(c.d),
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", String(FPS),
        "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", file,
      ], signal);
      out.push({ video: await readFile(file), seconds: c.d });
    }
    return out;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
