// 3D pages and videos built with three.js. Claude writes the page; Gen adds the import map that
// loads three.js from Gen itself (/vendor/three, copied there by scripts/vendor-three.mjs), because
// pages get no network: not in the browser's sandbox, and not in the worker's recorder.
// Pure helpers: safe to import from pages.

/** Where three.js is served from: Gen's own origin in the browser, the recorder's in the worker. */
export const THREE_BASE = "/vendor/three/";

const IMPORT_MAP = JSON.stringify({ imports: { three: `${THREE_BASE}three.module.js`, "three/addons/": `${THREE_BASE}addons/` } });

/** The page with Gen's import map first in <head> (any import map Claude wrote is dropped). */
export function withThreeImports(html: string): string {
  const tag = `<script type="importmap">${IMPORT_MAP}</script>`;
  const clean = html.replace(/<script[^>]*type=["']importmap["'][^>]*>[\s\S]*?<\/script>/gi, "");
  const head = clean.match(/<head[^>]*>/i);
  if (head) return clean.replace(head[0], `${head[0]}${tag}`);
  const doctype = clean.match(/<!doctype html[^>]*>/i);
  return doctype ? clean.replace(doctype[0], `${doctype[0]}${tag}`) : tag + clean;
}

/**
 * The Content-Security-Policy a 3D page is served with: its own sandbox (no cookies, no Gen API, no
 * navigating the window that shows it) and no network apart from three.js on `origin`.
 */
export function pageCsp(origin: string, opts: { sandbox?: boolean } = { sandbox: true }): string {
  return [
    ...(opts.sandbox ? ["sandbox allow-scripts allow-pointer-lock"] : []),
    "default-src 'none'",
    `script-src 'unsafe-inline' ${origin}${THREE_BASE}`,
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "media-src data: blob:",
    "font-src data:",
    "connect-src data: blob:",
    "worker-src blob:",
  ].join("; ");
}

/**
 * Lets Gen's player bar pause the page: the page's clock (performance.now, Date.now and the
 * requestAnimationFrame timestamp) stops while paused and its frames are held, then both carry on
 * where they were. Gen sends { gen: "pause" } / { gen: "play" }; the page reports its time
 * ({ gen: "time", t } in ms) a few times a second, and pointer moves ({ gen: "move" }, at most every
 * 200 ms) so the bar can show again. Only the parent page may control it.
 */
const PAUSE_JS = `(() => {
  const realNow = performance.now.bind(performance);
  const realDateNow = Date.now;
  const realRaf = window.requestAnimationFrame.bind(window);
  let paused = false, pausedAt = 0, offset = 0;
  const held = [];
  const now = () => (paused ? pausedAt : realNow() - offset);
  performance.now = now;
  Date.now = () => realDateNow() - (realNow() - now());
  window.requestAnimationFrame = (cb) => realRaf(() => (paused ? held.push(cb) : cb(now())));
  addEventListener("message", (e) => {
    if (e.source !== parent || !e.data) return;
    if (e.data.gen === "pause" && !paused) {
      pausedAt = now();
      paused = true;
    } else if (e.data.gen === "play" && paused) {
      offset = realNow() - pausedAt;
      paused = false;
      for (const cb of held.splice(0)) cb(now());
    }
  });
  setInterval(() => parent.postMessage({ gen: "time", t: now(), paused }, "*"), 250);
  let moved = 0;
  addEventListener("pointermove", () => {
    const at = realNow();
    if (at - moved < 200) return;
    moved = at;
    parent.postMessage({ gen: "move" }, "*");
  }, { passive: true });
})();`;

/**
 * The page for an <iframe srcdoc> on Gen (nginx forbids framing any URL of the site): the import map,
 * and the same policy as a <meta> tag. A <meta> policy can't hold `sandbox`: the iframe's sandbox
 * attribute does that part.
 */
export function framedPage(html: string, origin: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${pageCsp(origin, { sandbox: false })}"><script>${PAUSE_JS}</script>`;
  const page = withThreeImports(html);
  const head = page.match(/<head[^>]*>/i);
  return head ? page.replace(head[0], `${head[0]}${meta}`) : meta + page;
}

/** The page's <title>, cleaned up, for its name in Gen. */
export function pageTitle(html: string): string {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return (m?.[1] ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
}

const RULES = [
  'Use three.js as ES modules in <script type="module">: import * as THREE from "three"; addons from "three/addons/…" (for example "three/addons/controls/OrbitControls.js"). Gen adds the import map: don\'t write one.',
  "The page has no network: nothing may load from a URL (no CDNs, textures, models, fonts, HDRIs or fetch). Build geometry in code; make textures with CanvasTexture or DataTexture; use system fonts for any HTML text.",
  "Drive every motion from time (the requestAnimationFrame timestamp, THREE.Clock or performance.now), never from frame counts, and never use Math.random() without a fixed seed, so the same moment always looks the same.",
  "It may run without a graphics card (software rendering), so keep it light: under about 150k triangles, at most one shadow-casting light (or none), no post-processing passes unless asked for, and few transparent layers.",
  "Make it look professionally designed: considered colour and lighting, a good camera angle, smooth easing.",
].join("\n");

/** For an interactive page someone explores in the browser. */
export function interactiveSystem(): string {
  return [
    "You write a single self-contained HTML file: an interactive 3D page built with three.js.",
    "The scene fills the whole window (body margin 0, overflow hidden) and follows window resizes. Use renderer.setPixelRatio(Math.min(devicePixelRatio, 2)).",
    "Make it interactive the way the request suggests: at least orbit/zoom with OrbitControls, plus clicks, hover, keys or a small HTML control panel where it fits. Keep any UI minimal and out of the way.",
    "When nobody touches it, it must move by itself (a slow camera orbit or the scene's own animation), so it can also be recorded as a video.",
    "Give it a short, descriptive <title>.",
    RULES,
    "Reply with the HTML only, starting with <!doctype html>. No explanation and no code fence.",
  ].join("\n");
}

/** For a video: the page is recorded frame by frame in a headless browser at an exact size. */
export function videoSystem(width: number, height: number, seconds: number): string {
  return [
    "You write a single self-contained HTML file for a 3D video built with three.js. It is recorded frame by frame in a headless browser.",
    `The page is exactly ${width}x${height} px: body margin 0, overflow hidden, one full-size canvas, renderer.setPixelRatio(1). The video is ${seconds} seconds long; after the last motion, hold the final frame.`,
    "No user interaction: move the camera cinematically (dolly, orbit, crane) with eased motion, and pace it to fill the whole length. Any titles are HTML text over the canvas, animated from the same time.",
    RULES,
    "Reply with the HTML only, starting with <!doctype html>. No explanation and no code fence.",
  ].join("\n");
}

/** For changing an existing page or video. */
export function editRules(kind: "page" | "video"): string {
  return [
    kind === "page"
      ? "You change an existing interactive three.js page (a single self-contained HTML file)."
      : "You change an existing three.js video page (a single self-contained HTML file recorded frame by frame).",
    "Make only the change asked for. Keep everything else exactly as it is.",
    "The same rules still hold:",
    RULES,
  ].join("\n");
}
