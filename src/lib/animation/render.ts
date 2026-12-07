import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Records an HTML animation to MP4, frame by frame. clock.js replaces the page's clock, so every
// frame shows exactly its moment however long it takes to capture. Several tabs each render a slice
// of the frames, and the slices are joined without re-encoding. Runs in the worker (Chromium + ffmpeg).

export type RenderOptions = { html: string; width: number; height: number; durationS: number; fps?: number; signal?: AbortSignal };

// Read on first render (the worker runs from source; the web app imports this module but never renders).
let clock: string | undefined;
const clockScript = () => (clock ??= readFileSync(path.join(process.cwd(), "src/lib/animation/clock.js"), "utf8"));

function chromePath(): string {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  return process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/chromium-browser";
}

function launchOptions() {
  return {
    executablePath: chromePath(),
    headless: true,
    // The worker runs as an unprivileged user in Docker, where Chromium's sandbox can't start.
    args: ["--hide-scrollbars", "--mute-audio", "--font-render-hinting=none", ...(process.platform === "linux" ? ["--no-sandbox", "--disable-dev-shm-usage"] : [])],
  };
}

/** A still PNG of a self-contained page (Studio's title cards). The page gets no network. */
export async function snapshotHtml(html: string, width: number, height: number): Promise<Buffer> {
  const { default: puppeteer } = await import("puppeteer-core");
  const browser = await puppeteer.launch(launchOptions());
  try {
    const tab = await browser.newPage();
    await tab.setViewport({ width, height, deviceScaleFactor: 1 });
    await tab.setRequestInterception(true);
    tab.on("request", (r) => (r.url().startsWith("data:") || r.url() === "about:blank" ? r.continue() : r.abort()));
    await tab.setContent(html, { waitUntil: "load", timeout: 30_000 });
    return Buffer.from(await tab.screenshot({ type: "png" }));
  } finally {
    await browser.close().catch(() => {});
  }
}

/** Browser tabs per render: more is faster, up to the CPU count. */
const TABS = Math.max(1, Number(process.env.ANIMATION_TABS) || 4);

// One render at a time, so a burst of jobs can't swamp a shared server.
let queue: Promise<unknown> = Promise.resolve();
export function renderAnimation(o: RenderOptions): Promise<Buffer> {
  const run = queue.then(() => {
    if (o.signal?.aborted) throw new Error("Cancelled");
    return render(o);
  });
  queue = run.catch(() => {});
  return run;
}

async function ffmpeg(args: string[]) {
  const p = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
  let err = "";
  p.stderr.on("data", (d) => (err += d));
  const [code] = await once(p, "close");
  if (code !== 0) throw new Error(`ffmpeg failed: ${err.trim().slice(-300)}`);
}

async function render(o: RenderOptions): Promise<Buffer> {
  const fps = o.fps ?? 30;
  const frames = Math.round(o.durationS * fps);
  const tabs = Math.min(TABS, frames);
  const work = await mkdtemp(path.join(tmpdir(), "gen-anim-"));
  const page = path.join(work, "index.html");
  await writeFile(page, o.html);
  const { default: puppeteer } = await import("puppeteer-core");
  // One browser per slice: on Linux, tabs of one headless browser capturing at the same time
  // wait on each other (each screenshot brings its tab to the front) and stall.
  const browsers: Awaited<ReturnType<typeof puppeteer.launch>>[] = [];
  const launch = async () => {
    const b = await puppeteer.launch(launchOptions());
    browsers.push(b);
    return b;
  };
  const errors: string[] = [];
  try {
    const per = Math.ceil(frames / tabs);
    const slices = Array.from({ length: tabs }, (_, w) => ({ from: w * per, to: Math.min(frames, (w + 1) * per), file: path.join(work, `seg-${w}.mp4`) })).filter((s) => s.from < s.to);

    await Promise.all(
      slices.map(async (s) => {
        const tab = await (await launch()).newPage();
        await tab.setViewport({ width: o.width, height: o.height, deviceScaleFactor: 1 });
        await tab.evaluateOnNewDocument(clockScript());
        // The page may only load its own inline content: no network.
        await tab.setRequestInterception(true);
        tab.on("request", (r) => (r.url().startsWith("file:") || r.url().startsWith("data:") ? r.continue() : r.abort()));
        tab.on("pageerror", (e) => errors.length < 5 && errors.push((e as Error).message));
        await tab.goto(pathToFileURL(page).href, { waitUntil: "load", timeout: 30_000 });
        await tab.evaluate(() => (window as unknown as { __ready: () => Promise<void> }).__ready());

        const enc = spawn(
          "ffmpeg",
          ["-y", "-v", "error", "-f", "image2pipe", "-framerate", String(fps), "-c:v", "mjpeg", "-i", "-",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-r", String(fps), s.file],
          { stdio: ["pipe", "ignore", "pipe"] },
        );
        let encErr = "";
        enc.stderr.on("data", (d) => (encErr += d));
        const closed = once(enc, "close");
        // Frames before this slice are stepped through (timers and animation state), not captured.
        for (let f = 0; f < s.to; f++) {
          if (o.signal?.aborted) throw new Error("Cancelled");
          await tab.evaluate((t) => (window as unknown as { __seek: (t: number) => void }).__seek(t), (f * 1000) / fps);
          if (f < s.from) continue;
          const jpeg = await tab.screenshot({ type: "jpeg", quality: 92, optimizeForSpeed: true });
          if (!enc.stdin.write(jpeg)) await once(enc.stdin, "drain");
        }
        enc.stdin.end();
        const [code] = await closed;
        if (code !== 0) throw new Error(`ffmpeg failed: ${encErr.trim().slice(-300)}`);
        await tab.close();
      }),
    );

    const list = path.join(work, "list.txt");
    await writeFile(list, slices.map((s) => `file '${s.file}'`).join("\n"));
    const out = path.join(work, "out.mp4");
    await ffmpeg(["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", out]);
    if (errors.length) console.warn(`[animation] page errors while rendering: ${errors.join(" | ")}`);
    return await readFile(out);
  } finally {
    await Promise.all(browsers.map((b) => b.close().catch(() => {})));
    await rm(work, { recursive: true, force: true });
  }
}
