import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { snapshotHtml } from "@/lib/animation/render";
import { FPS, outputSize, overlap, titleCardHtml, totalLength, xfadeName, type Timeline } from "@/lib/studio-timeline";

// Renders a Studio timeline to MP4 with ffmpeg: every scene is scaled to the output size (fitted,
// with black bars where the shape differs), given a sound track (its own, or silence), then joined
// pairwise with an xfade/acrossfade (or a plain concat for a cut). Title cards are drawn to a PNG
// in the headless browser first, so they look the same as in the editor. Runs in the worker.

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
      else reject(new Error(`${cmd} failed: ${err.trim().slice(-400)}`));
    });
  });
}

async function hasAudio(file: string): Promise<boolean> {
  const out = await run("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", file]);
  return out.trim().length > 0;
}

const n = (v: number) => v.toFixed(3);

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
        filters.push(`[${v}:v]${fit},trim=duration=${d},setpts=PTS-STARTPTS[v${i}]`);
      } else {
        args.push("-f", "lavfi", "-t", d, "-i", `color=c=0x${s.color.slice(1)}:s=${W}x${H}:r=${FPS}`);
        const v = input++;
        filters.push(`[${v}:v]setsar=1,format=yuv420p,trim=duration=${d},setpts=PTS-STARTPTS[v${i}]`);
      }
      if (a == null) {
        args.push("-f", "lavfi", "-t", d, "-i", "anullsrc=r=48000:cl=stereo");
        a = input++;
      }
      filters.push(`[${a}:a]${audio},apad,atrim=duration=${d},asetpts=PTS-STARTPTS[a${i}]`);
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
        filters.push(`[${cv}][v${next}]concat=n=2:v=1:a=0[${nv}]`, `[${ca}][a${next}]concat=n=2:v=0:a=1[${na}]`);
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

    const out = path.join(work, "out.mp4");
    args.push(
      "-filter_complex", filters.join(";"),
      "-map", `[${cv}]`, "-map", `[${ca}]`,
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", String(FPS),
      "-c:a", "aac", "-b:a", "160k",
      "-t", n(len), "-movflags", "+faststart", out,
    );
    await run("ffmpeg", args, signal);
    return { video: await readFile(out), seconds: totalLength(t), width: W, height: H };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
