import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { CLOCK_JS } from "@/lib/animation/clock";
import { overlayDoc } from "@/lib/studio-timeline";

// Records an HTML animation to MP4, frame by frame. clock.ts replaces the page's clock, so every
// frame shows exactly its moment however long it takes to capture. Several tabs each render a slice
// of the frames, and the slices are joined without re-encoding. Runs in the worker (Chromium + ffmpeg).

export type RenderOptions = {
  html: string;
  width: number;
  height: number;
  durationS: number;
  fps?: number;
  signal?: AbortSignal;
  /** A three.js page: WebGL is switched on and three.js is served from node_modules (lib/three). */
  webgl?: boolean;
};

// three.js pages are served from this made-up origin, so their import map's /vendor/three/ paths
// resolve to something the recorder can answer. `.invalid` never resolves on a real network.
const WEBGL_ORIGIN = "https://render.gen.invalid";
const THREE_DIR = path.join(process.cwd(), "node_modules", "three");
// The app's standalone image has no node_modules/three, only the copy the build puts in public/.
const VENDOR_DIR = path.join(process.cwd(), "public", "vendor", "three");

/**
 * A file under /vendor/three/ (as public/vendor/three lays it out): from the three package where
 * it's installed (the worker), else from public/vendor/three (the app).
 */
async function threeFile(urlPath: string): Promise<Buffer | null> {
  const rel = decodeURIComponent(urlPath.slice("/vendor/three/".length));
  if (!rel.endsWith(".js")) return null;
  const addon = rel.startsWith("addons/");
  const pkgRoot = addon ? path.join(THREE_DIR, "examples", "jsm") : path.join(THREE_DIR, "build");
  const pkgFile = path.join(pkgRoot, addon ? rel.slice("addons/".length) : rel);
  const vendorFile = path.join(VENDOR_DIR, rel);
  for (const [file, root] of [[pkgFile, pkgRoot], [vendorFile, VENDOR_DIR]]) {
    if (!file.startsWith(root + path.sep)) return null; // no ../ out of the folder
    const body = await readFile(file).catch(() => null);
    if (body) return body;
  }
  return null;
}


function chromePath(): string {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  return process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/chromium-browser";
}

function launchOptions(webgl = false) {
  const linux = process.platform === "linux";
  return {
    executablePath: chromePath(),
    headless: true,
    args: [
      "--hide-scrollbars",
      "--mute-audio",
      "--font-render-hinting=none",
      // The worker runs as an unprivileged user in Docker, where Chromium's sandbox can't start.
      ...(linux ? ["--no-sandbox", "--disable-dev-shm-usage"] : []),
      // The server has no graphics card: WebGL runs on Mesa's software renderer (llvmpipe) through
      // ANGLE. Only for three.js pages, so other animations keep rendering as they always have.
      ...(linux && webgl ? ["--use-gl=angle", "--use-angle=gl-egl", "--ignore-gpu-blocklist"] : []),
    ],
  };
}

/**
 * A still PNG of a self-contained page (Studio's title cards, designs). The page gets no network.
 * `transparent`: where the page draws nothing, the PNG is see-through.
 */
export async function snapshotHtml(html: string, width: number, height: number, opts: { transparent?: boolean } = {}): Promise<Buffer> {
  const { default: puppeteer } = await import("puppeteer-core");
  const browser = await puppeteer.launch(launchOptions());
  try {
    const tab = await browser.newPage();
    await tab.setViewport({ width, height, deviceScaleFactor: 1 });
    await tab.setRequestInterception(true);
    tab.on("request", (r) => (r.url().startsWith("data:") || r.url() === "about:blank" ? r.continue() : r.abort()));
    await tab.setContent(html, { waitUntil: "load", timeout: 30_000 });
    // Web fonts and images are inline, but text is laid out only once fonts are ready.
    await tab.evaluate(() => document.fonts.ready.then(() => undefined));
    return Buffer.from(await tab.screenshot({ type: "png", omitBackground: Boolean(opts.transparent) }));
  } finally {
    await browser.close().catch(() => {});
  }
}

/** A whole-page screenshot stops this far down (taller pictures are too big to look at, or send to Claude). */
export const MAX_SHOT_HEIGHT = 6000;

/** What a 3D page did when it ran: its errors and warnings, and screenshots (JPEG) a moment apart. */
export type PageCheck = { errors: string[]; shots: Buffer[]; /** With `sections`: a screenshot of each of those parts (by id) that is on the page. */ sectionShots?: Record<string, Buffer> };

/**
 * Runs a three.js page (with its import map) for a few seconds in real time, the way a person would
 * see it, for Claude's fix rounds: the same no-network rules and three.js serving as recording.
 */
export async function inspectThreePage(
  html: string,
  o: {
    width?: number;
    height?: number;
    at?: number[];
    png?: boolean;
    /** The whole page from the top, not just the window (up to MAX_SHOT_HEIGHT pixels tall). */
    full?: boolean;
    /** Only this part: the element with this id (a webpage's section). */
    section?: string;
    /** Also a screenshot of each of these parts (elements by id), once, at the first time in `at`. */
    sections?: string[];
  } = {},
): Promise<PageCheck> {
  const { default: puppeteer } = await import("puppeteer-core");
  const browser = await puppeteer.launch(launchOptions(usesWebgl(html)));
  const errors: string[] = [];
  const note = (m: string) => errors.length < 12 && !errors.includes(m) && errors.push(m.slice(0, 400));
  try {
    const tab = await browser.newPage();
    await tab.setViewport({ width: o.width ?? 1280, height: o.height ?? 720, deviceScaleFactor: 1 });
    await tab.setRequestInterception(true);
    const self = `${WEBGL_ORIGIN}/`;
    tab.on("request", (r) => {
      const url = r.url();
      if (url.startsWith("data:") || url.startsWith("blob:")) return void r.continue();
      if (url === self) return void r.respond({ status: 200, contentType: "text/html; charset=utf-8", body: html });
      const at = url.startsWith(WEBGL_ORIGIN) ? new URL(url).pathname : "";
      if (!at.startsWith("/vendor/three/")) {
        if (at !== "/favicon.ico") note(`Blocked a request (the page has no network): ${url.slice(0, 200)}`);
        return void r.abort();
      }
      threeFile(at)
        .then((body) => (body ? r.respond({ status: 200, contentType: "text/javascript", body }) : (note(`No such three.js file: ${at}`), r.abort())))
        .catch(() => r.abort());
    });
    tab.on("pageerror", (e) => note(`Error: ${(e as Error).message}`));
    // "Failed to load resource" only repeats a blocked request, already noted above.
    tab.on("console", (m) => (m.type() === "error" || m.type() === "warn") && !m.text().startsWith("Failed to load resource") && note(`console.${m.type()}: ${m.text()}`));
    await tab.goto(self, { waitUntil: "load", timeout: 30_000 });
    const shots: Buffer[] = [];
    const sectionShots: Record<string, Buffer> = {};
    let waited = 0;
    for (const t of o.at ?? [1500, 4000]) {
      await new Promise((r) => setTimeout(r, Math.max(0, t - waited)));
      waited = t;
      const kind = o.png ? ({ type: "png" } as const) : ({ type: "jpeg", quality: 70 } as const);
      const part = o.section ? await tab.$(`#${o.section.replace(/[^\w-]/g, "")}`) : null;
      if (o.section && !part) note(`There's no part with the id "${o.section}" on the page; this is the top of the page instead`);
      if (part) shots.push(Buffer.from(await part.screenshot(kind)));
      else if (o.full) {
        const tall = (await tab.evaluate("Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)")) as number;
        shots.push(Buffer.from(await tab.screenshot({ ...kind, captureBeyondViewport: true, clip: { x: 0, y: 0, width: o.width ?? 1280, height: Math.min(Math.max(tall, o.height ?? 720), MAX_SHOT_HEIGHT) } })));
      } else shots.push(Buffer.from(await tab.screenshot(kind)));
      if (o.sections && !Object.keys(sectionShots).length) {
        for (const id of o.sections) {
          const el = await tab.$(`#${id.replace(/[^\w-]/g, "")}`);
          const box = el && (await el.boundingBox());
          if (el && box && box.height > 0 && box.height <= MAX_SHOT_HEIGHT) sectionShots[id] = Buffer.from(await el.screenshot({ type: "jpeg", quality: 70 }));
        }
      }
    }
    return { errors, shots, ...(o.sections ? { sectionShots } : {}) };
  } finally {
    await browser.close().catch(() => {});
  }
}

/**
 * Whether a page draws with WebGL (three.js and the like). Only those get the software GPU: setting it
 * up makes a plain page's first screenshot take seconds instead of a fraction of one.
 */
export const usesWebgl = (html: string) => /webgl|experimental-webgl|\/vendor\/three\/|from\s+["']three["']|THREE\./i.test(html);

/** One step when the Assistant uses a page: what to do, and where (a CSS selector, or the visible text to find). */
export type PageAction =
  | { do: "click" | "hover"; selector?: string; text?: string }
  | { do: "type"; selector?: string; text?: string; value: string }
  | { do: "select"; selector?: string; text?: string; value: string }
  | { do: "press"; key: string }
  | { do: "scroll"; selector?: string; text?: string; y?: number }
  | { do: "wait"; seconds: number }
  | { do: "read"; selector?: string; text?: string }
  | { do: "screenshot" };

/**
 * Uses a page the way a person would (for the Assistant to test what it made): runs it like a fix
 * round does (no network), then clicks, types, scrolls and so on in order, taking a screenshot where
 * asked and at the end. Returns what each step did, the screenshots and anything the page reported.
 */
export async function interactWithPage(html: string, o: { width: number; height: number; actions: PageAction[]; mobile?: boolean }): Promise<{ log: string[]; shots: Buffer[]; errors: string[] }> {
  const { default: puppeteer } = await import("puppeteer-core");
  const browser = await puppeteer.launch(launchOptions(usesWebgl(html)));
  const errors: string[] = [];
  const note = (m: string) => errors.length < 12 && !errors.includes(m) && errors.push(m.slice(0, 400));
  const log: string[] = [];
  const shots: Buffer[] = [];
  try {
    const tab = await browser.newPage();
    await tab.setViewport({ width: o.width, height: o.height, deviceScaleFactor: 1, isMobile: Boolean(o.mobile), hasTouch: Boolean(o.mobile) });
    await tab.setRequestInterception(true);
    const self = `${WEBGL_ORIGIN}/`;
    tab.on("request", (r) => {
      const url = r.url();
      if (url.startsWith("data:") || url.startsWith("blob:")) return void r.continue();
      if (url === self) return void r.respond({ status: 200, contentType: "text/html; charset=utf-8", body: html });
      if (!url.startsWith(`${self}#`) && !url.endsWith("/favicon.ico")) note(`Blocked a request (the page has no network): ${url.slice(0, 200)}`);
      return void r.abort();
    });
    tab.on("pageerror", (e) => note(`Error: ${(e as Error).message}`));
    tab.on("console", (m) => (m.type() === "error" || m.type() === "warn") && !m.text().startsWith("Failed to load resource") && note(`console.${m.type()}: ${m.text()}`));
    tab.on("dialog", (d) => {
      log.push(`The page showed a ${d.type()}: "${d.message().slice(0, 200)}" (accepted)`);
      void d.accept().catch(() => {});
    });
    await tab.goto(self, { waitUntil: "load", timeout: 30_000 });
    await new Promise((r) => setTimeout(r, 400));
    // JPEG: several times smaller and quicker than PNG, for the Assistant to look at and the chat to show.
    const shot = async () => shots.length < 6 && shots.push(Buffer.from(await tab.screenshot({ type: "jpeg", quality: 85 })));
    const find = async (a: { selector?: string; text?: string }) => {
      const sel = a.selector?.trim() ? a.selector.trim() : a.text?.trim() ? `::-p-text(${a.text.trim().replace(/[()]/g, "")})` : "";
      if (!sel) return { el: null, what: "nothing (give a selector or text)" };
      const el = await tab.$(sel).catch(() => null);
      return { el, what: a.selector ? `"${a.selector}"` : `the text "${a.text}"` };
    };
    for (const [n, a] of o.actions.entries()) {
      const step = `${n + 1}. ${a.do}`;
      try {
        if (a.do === "wait") {
          await new Promise((r) => setTimeout(r, Math.min(10, Math.max(0, a.seconds)) * 1000));
          log.push(`${step}: waited ${a.seconds} s`);
        } else if (a.do === "press") {
          await tab.keyboard.press(a.key as never);
          log.push(`${step}: pressed ${a.key}`);
        } else if (a.do === "screenshot") {
          await shot();
          log.push(`${step}: screenshot ${shots.length}`);
        } else if (a.do === "scroll" && a.y !== undefined && !a.selector && !a.text) {
          await tab.evaluate(`window.scrollTo({ top: ${Number(a.y) || 0}, behavior: "instant" })`);
          log.push(`${step}: scrolled to ${a.y} px`);
        } else {
          const { el, what } = await find(a);
          if (!el) {
            log.push(`${step}: couldn't find ${what}`);
            continue;
          }
          if (a.do === "click") await el.click();
          else if (a.do === "hover") await el.hover();
          else if (a.do === "type") {
            await el.click({ count: 3 }).catch(() => {});
            await el.type(a.value, { delay: 5 });
          } else if (a.do === "select") await el.select(a.value);
          else if (a.do === "scroll") await el.scrollIntoView();
          else if (a.do === "read") {
            const text = String(await el.evaluate((e) => ((e as HTMLElement).innerText || (e as HTMLInputElement).value || e.textContent || "").trim()).catch(() => ""));
            log.push(`${step} ${what}: "${text.replace(/\s+/g, " ").slice(0, 500)}"`);
            continue;
          }
          await new Promise((r) => setTimeout(r, 200));
          log.push(`${step} ${what}: done`);
        }
      } catch (e) {
        log.push(`${step}: failed (${e instanceof Error ? e.message.slice(0, 160) : String(e)})`);
      }
    }
    await new Promise((r) => setTimeout(r, 150));
    if (!o.actions.length || o.actions[o.actions.length - 1].do !== "screenshot") await shot();
    return { log, shots, errors };
  } finally {
    await browser.close().catch(() => {});
  }
}

const DESKTOP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const PHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

/**
 * A screenshot of a webpage on the internet (lib/web-shot). Unlike Gen's own pages it has network,
 * but every request (the page, its redirects, everything it loads) goes through `allow` first, which
 * refuses anything not on the public internet. Returns the PNG, the page's height, title and final
 * address, and how many requests were refused.
 */
export async function screenshotUrlPage(
  url: string,
  o: { width: number; height: number; full: boolean; seconds: number; mobile?: boolean; allow: (url: string) => Promise<boolean> },
): Promise<{ png: Buffer; height: number; title: string; finalUrl: string; blocked: number }> {
  const { default: puppeteer } = await import("puppeteer-core");
  const browser = await puppeteer.launch(launchOptions(false));
  let blocked = 0;
  try {
    const tab = await browser.newPage();
    await tab.setViewport({ width: o.width, height: o.height, deviceScaleFactor: 1, isMobile: Boolean(o.mobile), hasTouch: Boolean(o.mobile) });
    await tab.setUserAgent(o.mobile ? PHONE_UA : DESKTOP_UA);
    await tab.setRequestInterception(true);
    tab.on("request", (r) => {
      const u = r.url();
      if (u.startsWith("data:") || u.startsWith("blob:")) return void r.continue();
      o.allow(u)
        .then((ok) => {
          if (ok) return r.continue();
          blocked++;
          return r.abort("accessdenied");
        })
        .catch(() => r.abort());
    });
    const res = await tab.goto(url, { waitUntil: "networkidle2", timeout: 30_000 }).catch(async (e: unknown) => {
      // Some sites never go quiet (ads, live chat): use what has loaded.
      if (e instanceof Error && /timeout/i.test(e.message) && tab.url() !== "about:blank") return null;
      throw new Error(`Couldn't open ${url}: ${e instanceof Error ? e.message.replace(/ at .*$/, "") : String(e)}`);
    });
    if (res && res.status() >= 400) throw new Error(`${url} answered ${res.status()}`);
    await new Promise((r) => setTimeout(r, o.seconds * 1000));
    const tall = (await tab.evaluate("Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)")) as number;
    const height = o.full ? Math.min(Math.max(tall, o.height), MAX_SHOT_HEIGHT) : o.height;
    const png = Buffer.from(await tab.screenshot({ type: "png", captureBeyondViewport: o.full, clip: { x: 0, y: 0, width: o.width, height } }));
    return { png, height: tall, title: ((await tab.title()) || "").slice(0, 200), finalUrl: tab.url(), blocked };
  } finally {
    await browser.close().catch(() => {});
  }
}

/** Browser tabs per render: more is faster, up to the CPU count. */
const TABS = Math.max(1, Number(process.env.ANIMATION_TABS) || 4);

// One render at a time, so a burst of jobs can't swamp a shared server.
let queue: Promise<unknown> = Promise.resolve();
function queued<T>(job: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const run = queue.then(() => {
    if (signal?.aborted) throw new Error("Cancelled");
    return job();
  });
  queue = run.catch(() => {});
  return run;
}

export function renderAnimation(o: RenderOptions): Promise<Buffer> {
  return queued(() => render(o), o.signal);
}

/**
 * Records a page with a see-through background (a Studio overlay) as PNG frames with alpha,
 * f-00001.png, f-00002.png… in `dir`, for ffmpeg to lay over a video.
 */
export function renderTransparentFrames(o: RenderOptions & { dir: string }): Promise<number> {
  return queued(() => capture(o, o.dir), o.signal);
}

async function ffmpeg(args: string[]) {
  const p = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
  let err = "";
  p.stderr.on("data", (d) => (err += d));
  const [code] = await once(p, "close");
  if (code !== 0) throw new Error(`ffmpeg failed: ${err.trim().slice(-300)}`);
}

async function render(o: RenderOptions): Promise<Buffer> {
  const work = await mkdtemp(path.join(tmpdir(), "gen-anim-"));
  try {
    const slices = await capture(o, null, work);
    const list = path.join(work, "list.txt");
    await writeFile(list, Array.from({ length: slices }, (_, w) => `file '${path.join(work, `seg-${w}.mp4`)}'`).join("\n"));
    const out = path.join(work, "out.mp4");
    await ffmpeg(["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", out]);
    return await readFile(out);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/**
 * Steps the page through every frame in several browsers at once. With `pngDir`, each frame is
 * saved there as a see-through PNG (returns the frame count); otherwise each browser encodes its
 * slice to seg-N.mp4 in `work` (returns the slice count).
 */
async function capture(o: RenderOptions, pngDir: string | null, segDir?: string): Promise<number> {
  const fps = o.fps ?? 30;
  const frames = Math.round(o.durationS * fps);
  const tabs = Math.min(TABS, frames);
  const work = await mkdtemp(path.join(tmpdir(), "gen-anim-"));
  const page = path.join(work, "index.html");
  await writeFile(page, pngDir ? overlayDoc(o.html) : o.html);
  const { default: puppeteer } = await import("puppeteer-core");
  // One browser per slice: on Linux, tabs of one headless browser capturing at the same time
  // wait on each other (each screenshot brings its tab to the front) and stall.
  const browsers: Awaited<ReturnType<typeof puppeteer.launch>>[] = [];
  const launch = async () => {
    const b = await puppeteer.launch(launchOptions(o.webgl));
    browsers.push(b);
    return b;
  };
  const errors: string[] = [];
  try {
    const per = Math.ceil(frames / tabs);
    const slices = Array.from({ length: tabs }, (_, w) => ({ from: w * per, to: Math.min(frames, (w + 1) * per), file: path.join(segDir ?? work, `seg-${w}.mp4`) })).filter((s) => s.from < s.to);

    await Promise.all(
      slices.map(async (s) => {
        const tab = await (await launch()).newPage();
        await tab.setViewport({ width: o.width, height: o.height, deviceScaleFactor: 1 });
        await tab.evaluateOnNewDocument(CLOCK_JS);
        // The page may only load itself and inline (data:) content: no network, and no other local
        // files (Claude writes this HTML, so a file: URL could otherwise show secrets in the video).
        await tab.setRequestInterception(true);
        const self = o.webgl ? `${WEBGL_ORIGIN}/` : pathToFileURL(page).href;
        tab.on("request", (r) => {
          const url = r.url();
          if (url.startsWith("data:") || url.startsWith("blob:")) return void r.continue();
          if (!o.webgl) return void (url === self ? r.continue() : r.abort());
          // A three.js page: the page itself and three.js, answered here; nothing else.
          if (url === self) return void r.respond({ status: 200, contentType: "text/html; charset=utf-8", body: o.html });
          const at = url.startsWith(WEBGL_ORIGIN) ? new URL(url).pathname : "";
          if (!at.startsWith("/vendor/three/")) return void r.abort();
          threeFile(at)
            .then((body) => (body ? r.respond({ status: 200, contentType: "text/javascript", body }) : r.abort()))
            .catch(() => r.abort());
        });
        tab.on("pageerror", (e) => errors.length < 5 && errors.push((e as Error).message));
        await tab.goto(self, { waitUntil: "load", timeout: 30_000 });
        await tab.evaluate(() => (window as unknown as { __ready: () => Promise<void> }).__ready());

        if (pngDir) {
          for (let f = 0; f < s.to; f++) {
            if (o.signal?.aborted) throw new Error("Cancelled");
            await tab.evaluate((t) => (window as unknown as { __seek: (t: number) => void }).__seek(t), (f * 1000) / fps);
            if (f < s.from) continue;
            const png = await tab.screenshot({ type: "png", omitBackground: true, optimizeForSpeed: true });
            await writeFile(path.join(pngDir, `f-${String(f + 1).padStart(5, "0")}.png`), png);
          }
          await tab.close();
          return;
        }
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

    if (errors.length) console.warn(`[animation] page errors while rendering: ${errors.join(" | ")}`);
    return pngDir ? frames : slices.length;
  } finally {
    await Promise.all(browsers.map((b) => b.close().catch(() => {})));
    await rm(work, { recursive: true, force: true });
  }
}
