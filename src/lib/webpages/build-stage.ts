import { FRAME_LINKS, inHead, webPageCsp } from "./page";

// The live builder view's page (an <iframe srcdoc>, sandboxed like every webpage): the page as a team
// of agents writes it, section by section, with each agent's cursor at the element it's writing, a
// frame around it, and counters for agents, layers and sections. Gen's page sends it the live build
// every moment (postMessage); nothing here is staged: it shows what the agents have really written.

export const BUILD_MESSAGE = "gen-build";

export function buildStageHtml(): string {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${webPageCsp({ sandbox: false })}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style id="gen-theme"></style>
<style id="gen-tw"></style>
<style>
.gen-slot{position:relative}
.gen-empty{min-height:200px;margin:14px;border:2px dashed rgba(128,128,128,.4);border-radius:14px;display:flex;align-items:center;justify-content:center;
  font:600 15px/1.4 ui-sans-serif,system-ui,sans-serif;color:rgba(128,128,128,.9);text-align:center}
.gen-empty small{display:block;font-weight:500;font-size:12px;opacity:.8}
#gen-planning{min-height:100vh;display:flex;align-items:center;justify-content:center;font:600 16px ui-sans-serif,system-ui,sans-serif;color:#8a93a6;background:#0f1117}
#gen-planning.gp-on{display:block;padding:48px clamp(16px,5vw,64px) 120px;font:400 14px/1.5 ui-sans-serif,system-ui,sans-serif;color:#c9d1e0}
.gp small{font:600 11px ui-sans-serif,system-ui,sans-serif;letter-spacing:.12em;color:#8b9cff}
.gp h1{margin:6px 0 14px;font:700 clamp(24px,4vw,40px)/1.15 ui-sans-serif,system-ui,sans-serif;color:#fff}
.gp-sw{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:28px}.gp-sw span{display:flex;align-items:center;gap:6px;padding:4px 8px 4px 4px;border-radius:999px;background:#171a22;border:1px solid #2a2f3b;font:500 11px ui-monospace,monospace;color:#9aa3b5}
.gp-sw i{width:18px;height:18px;border-radius:50%;border:1px solid rgba(255,255,255,.2)}
.gp-secs{display:flex;flex-direction:column;gap:14px}.gp-sec{padding:16px;border-radius:14px;background:#171a22;border:1px solid #2a2f3b}
.gp-name{font:600 15px ui-sans-serif,system-ui,sans-serif;color:#fff}.gp-sec p{margin:6px 0 10px;color:#9aa3b5}
.gp-parts{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:8px}.gp-parts span{padding:14px 10px;border:1.5px dashed #3b4252;border-radius:10px;font:500 12px ui-monospace,monospace;color:#8b9cff;text-align:center}
.gp-parts span.w{grid-column:1/-1}
.gp-think{white-space:pre-wrap;font:400 13px/1.55 ui-monospace,monospace;color:#9aa3b5}
.gp-dots::after{content:"";animation:gp-d 1.2s steps(4,end) infinite}@keyframes gp-d{0%{content:""}25%{content:"."}50%{content:".."}75%{content:"..."}}
#gen-canvas{position:fixed;inset:0;z-index:2147483646;pointer-events:none}
#gen-hud{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:2147483647;pointer-events:none;display:flex;align-items:center;gap:10px;padding:8px 14px;
  border-radius:999px;background:rgba(18,20,26,.92);border:1px solid rgba(255,255,255,.12);box-shadow:0 10px 30px rgba(0,0,0,.4);
  font:500 12px/1 ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif;color:#e8ecf5;white-space:nowrap}
#gen-hud .d{display:flex;gap:3px}#gen-hud .d i{width:8px;height:8px;border-radius:50%;display:block;opacity:.35}#gen-hud .d i.on{opacity:1}
#gen-hud .m{color:#9aa3b5}#gen-hud .ph{padding:4px 8px;border-radius:999px;background:rgba(255,255,255,.1);font-weight:600}
</style></head><body>
<div id="gen-planning">The planner agent is planning the page…</div>
<div id="gen-root"></div>
<canvas id="gen-canvas"></canvas>
<div id="gen-hud"><span class="d"></span><span class="a">1 agent</span><span class="m l">0 layers</span><span class="m s"></span><span class="ph">Planning</span></div>
<script>${STAGE_RUNTIME}</script>
<script>${PICKER_RUNTIME}</script>
<script>${FRAME_LINKS}</script>
</body></html>`;
}

export const PICK_MESSAGE = "gen-pick";
export const COMMENT_MODE_MESSAGE = "gen-comment-mode";
export const PINS_MESSAGE = "gen-pins";

/** A finished page with the comment picker and pins put in (it runs in the same sandboxed frame). */
export function withCommenting(doc: string): string {
  // In the head (see inHead), running once the page has loaded.
  return inHead(doc, `<script>addEventListener("DOMContentLoaded", () => {${PICKER_RUNTIME}});</script>`);
}

/**
 * Comments, inside the frame: in comment mode the element under the pointer is outlined and a click
 * sends Gen where it is (its section, its path inside it, its text) instead of doing what it would;
 * the person's comments show as numbered pins on their elements, coloured by where they are
 * (purple waiting, amber being applied, green done, red failed).
 */
const PICKER_RUNTIME = String.raw`(() => {
let on = false, pins = [];
const box = document.createElement("div");
box.style.cssText = "position:fixed;z-index:2147483645;pointer-events:none;border:2px solid #a855f7;background:rgba(168,85,247,.08);border-radius:4px;display:none;box-sizing:border-box";
const layer = document.createElement("div");
layer.style.cssText = "position:fixed;inset:0;z-index:2147483645;pointer-events:none";
document.documentElement.append(box, layer);
const ours = (el) => !el || el === document.body || el === document.documentElement || el === box || layer.contains(el) || (el.closest && el.closest("#gen-hud,#gen-canvas"));
const rootOf = (el) => (el.closest && el.closest("section[data-agent-section]")) || document.body;
function pathOf(el) {
  const root = rootOf(el), parts = [];
  for (let e = el; e && e !== root && parts.length < 10; e = e.parentElement) {
    let i = 1;
    for (let s = e.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === e.tagName) i++;
    parts.unshift(e.tagName.toLowerCase() + ":nth-of-type(" + i + ")");
  }
  return parts.join(" > ");
}
function find(section, path) {
  const root = (section && document.querySelector('section[data-agent-section="' + CSS.escape(section) + '"]')) || document.body;
  if (!path) return root;
  try { return root.querySelector(":scope > " + path) || root; } catch { return root; }
}
addEventListener("message", (e) => {
  const d = e.data || {};
  if (d.type === "${COMMENT_MODE_MESSAGE}") { on = Boolean(d.on); document.documentElement.style.cursor = on ? "crosshair" : ""; if (!on) box.style.display = "none"; }
  if (d.type === "${PINS_MESSAGE}") pins = Array.isArray(d.pins) ? d.pins : [];
});
addEventListener("mousemove", (e) => {
  if (!on) return;
  const el = e.target;
  if (ours(el)) { box.style.display = "none"; return; }
  const r = el.getBoundingClientRect();
  Object.assign(box.style, { display: "block", left: r.left - 2 + "px", top: r.top - 2 + "px", width: r.width + 4 + "px", height: r.height + 4 + "px" });
}, true);
const block = (e) => { if (on && !ours(e.target)) { e.preventDefault(); e.stopPropagation(); } };
addEventListener("mousedown", block, true);
addEventListener("submit", block, true);
addEventListener("click", (e) => {
  if (!on || ours(e.target)) return;
  e.preventDefault(); e.stopPropagation();
  const el = e.target, root = rootOf(el), r = el.getBoundingClientRect();
  const text = (el.innerText || el.getAttribute("alt") || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().slice(0, 120);
  const part = el.closest && el.closest("[data-agent-part]");
  parent.postMessage({ type: "${PICK_MESSAGE}", section: root === document.body ? "" : root.getAttribute("data-agent-section"), part: part ? part.getAttribute("data-agent-part") : "", path: pathOf(el), excerpt: text, tag: el.tagName.toLowerCase(), rect: { x: r.left, y: r.top, w: r.width, h: r.height } }, "*");
}, true);
const COLORS = { queued: "#a855f7", applying: "#f59e0b", done: "#22c55e", failed: "#ef4444" };
function draw(now) {
  let html = "";
  for (const p of pins) {
    const el = find(p.section, p.path), r = el.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) continue;
    const x = Math.max(4, Math.min(innerWidth - 28, r.left - 10)), y = Math.max(4, Math.min(innerHeight - 28, r.top - 10));
    const pulse = p.status === "applying" ? ";box-shadow:0 0 0 " + (3 + 3 * Math.sin(now / 200)) + "px rgba(245,158,11,.35)" : "";
    html += '<div style="position:absolute;left:' + x + "px;top:" + y + "px;width:24px;height:24px;border-radius:12px 12px 12px 2px;background:" + (COLORS[p.status] || COLORS.queued) +
      ';color:#fff;font:700 12px/24px ui-sans-serif,system-ui,sans-serif;text-align:center;border:2px solid #fff' + pulse + '">' + Number(p.n) + "</div>";
  }
  if (layer.innerHTML !== html) layer.innerHTML = html;
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);
})();`;

const STAGE_RUNTIME = String.raw`(() => {
const COLORS = ["#ff5c8a", "#ffd23f", "#3ddc97", "#4da3ff", "#b388ff", "#ff9f40", "#5ef2ff", "#ffffff", "#f472b6", "#a3e635"];
const BLUE = "#3b82f6", GREEN = "#22c55e", TEAM = "#8b9cff";
const PHASE = { planning: "Planning", building: "Building", reviewing: "Reviewing", done: "Done", failed: "Stopped" };
const theme = document.getElementById("gen-theme"), root = document.getElementById("gen-root"), planning = document.getElementById("gen-planning");
const cv = document.getElementById("gen-canvas"), cx = cv.getContext("2d");
const hud = document.getElementById("gen-hud"), dots = hud.querySelector(".d"), hudA = hud.querySelector(".a"), hudL = hud.querySelector(".l"), hudS = hud.querySelector(".s"), hudP = hud.querySelector(".ph");
const slots = new Map(), agents = new Map();
let phase = "planning", order = [], team = 0;
const color = (n) => COLORS[(n - 1) % COLORS.length];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// While the planner writes its plan (JSON, half-finished): the title, the palette, and each section
// with its brief and its parts, as far as they've been written.
const unq = (v) => v.replace(/\\n/g, " ").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
function readPlan(t) {
  const title = (t.match(/"title"\s*:\s*"((?:[^"\\]|\\.)*)/) || [])[1] || "";
  const colors = [], names = new Set();
  for (const m of t.matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\b/g)) if (!names.has(m[1])) { names.add(m[1]); colors.push([m[1], m[2]]); }
  const starts = [...t.matchAll(/\{\s*"id"\s*:\s*"([^"]*)"\s*,\s*"name"\s*:\s*"((?:[^"\\]|\\.)*)/g)];
  const sections = starts.map((m, i) => {
    const chunk = t.slice(m.index, i + 1 < starts.length ? starts[i + 1].index : t.length);
    const brief = (chunk.match(/"brief"\s*:\s*"((?:[^"\\]|\\.)*)/) || [])[1] || "";
    const at = chunk.indexOf('"parts"');
    const parts = at < 0 ? [] : [...chunk.slice(at).matchAll(/"id"\s*:\s*"([^"]*)"(?:[^{}]*?"wide"\s*:\s*(true|false))?/g)].map((p) => ({ id: p[1], wide: p[2] === "true" }));
    return { name: unq(m[2]), brief: unq(brief), parts };
  });
  return { title: unq(title), colors, sections };
}
let planShown = null;
function showPlan(text) {
  if (text === planShown) return;
  planShown = text;
  const p = readPlan(text || "");
  planning.classList.add("gp-on");
  planning.innerHTML = '<div class="gp"><small>THE PLANNER AGENT IS PLANNING</small><h1>' + (esc(p.title) || "Reading the brief…") + "</h1>" +
    (p.colors.length ? '<div class="gp-sw">' + p.colors.slice(0, 12).map((c) => '<span><i style="background:' + c[1] + '"></i>' + esc(c[0].slice(2)) + "</span>").join("") + "</div>" : "") +
    '<div class="gp-secs">' + p.sections.map((sec, i) => '<div class="gp-sec"><div class="gp-name">' + (i + 1) + ". " + esc(sec.name) + "</div>" + (sec.brief ? "<p>" + esc(sec.brief) + "</p>" : "") +
      (sec.parts.length ? '<div class="gp-parts">' + sec.parts.map((pt) => '<span class="' + (pt.wide ? "w" : "") + '">' + esc(pt.id) + "</span>").join("") + "</div>" : "") + "</div>").join("") + "</div></div>";
}

// Before the plan: the brief, and the planner's thinking as it comes (or a timer while it reads).
let thinkingShown = null;
function showThinking(brief, thinking, sections) {
  if (sections) return;
  const key = brief + "\u0000" + thinking;
  if (key === thinkingShown) return;
  thinkingShown = key;
  planning.classList.add("gp-on");
  const tail = thinking.length > 1400 ? "…" + thinking.slice(-1400) : thinking;
  planning.innerHTML = '<div class="gp"><small>THE PLANNER AGENT IS PLANNING</small><h1>' + (thinking ? "Thinking it through" : "Reading the brief") + "</h1>" +
    (brief ? '<div class="gp-sec"><div class="gp-name">The brief</div><p>' + esc(brief.length > 900 ? brief.slice(0, 900) + "…" : brief) + "</p></div>" : "") +
    '<div class="gp-sec" style="margin-top:14px"><div class="gp-name">' + (thinking ? "Its thinking" : "Thinking…") + '</div><p class="gp-think">' + (tail ? esc(tail) : '<span class="gp-dots">reading the brief and choosing a look</span>') + "</p></div></div>";
}

function apply(d) {
  phase = d.phase;
  if (d.phase === "planning") {
    if (d.planText) showPlan(d.planText);
    else showThinking(d.brief || "", d.planThinking || "", d.sections.length);
  }
  if (theme.textContent !== (d.css || "")) theme.textContent = d.css || "";
  const tw = document.getElementById("gen-tw");
  if (tw && d.twCss != null && tw.textContent !== d.twCss) tw.textContent = d.twCss;
  planning.style.display = d.sections.length ? "none" : "flex";
  order = d.sections.map((s) => s.id);
  team = d.sections.reduce((m, s) => Math.max(m, s.parts.length), 0);
  d.sections.forEach((s, i) => {
    let slot = slots.get(s.id);
    if (!slot) {
      const el = document.createElement("div");
      el.className = "gen-slot";
      slot = { el, html: null, doneAt: 0, grewAt: 0 };
      slots.set(s.id, slot);
    }
    if (root.children[i] !== slot.el) root.insertBefore(slot.el, root.children[i] || null);
    if (s.status === "done" && slot.status !== "done") slot.doneAt = performance.now();
    Object.assign(slot, { status: s.status, name: s.name, parts: s.parts, planning: !!s.planning });
    if (s.status === "waiting" || !s.parts.length) {
      // Not built yet: being planned, planned (its parts as a wireframe), or still to come.
      const note = s.status === "failed" ? "this section didn't come out" : s.planning ? "The planner agent is splitting it into parts…" : s.parts.length ? "Planned: the team starts on it next" : "the team gets here after the sections above";
      const shape = "empty|" + note + "|" + s.parts.map((p) => p.id).join(",");
      if (slot.shape !== shape) {
        slot.shape = shape;
        slot.el.classList.add("gen-empty");
        slot.el.innerHTML = "<div>" + esc(s.name) + "<small>" + note + "</small>" +
          (s.parts.length ? '<div class="gp-parts" style="margin-top:12px;min-width:min(560px,80vw)">' + s.parts.map((p) => '<span class="' + (p.wide ? "w" : "") + '">' + esc(p.id) + "</span>").join("") + "</div>" : "") + "</div>";
      }
    } else {
      // The section's frame (its layout and an empty grid cell per part), built once; then each part's
      // HTML goes into its own cell. Each agent's half-written markup (a <style> or a tag still open)
      // is closed inside its own cell, so it can't hide the parts the other agents are writing.
      const shape = s.id + "|" + s.css + "|" + s.parts.map((p) => p.id + (p.wide ? "*" : "")).join(",");
      if (slot.shape !== shape) {
        slot.shape = shape;
        slot.el.classList.remove("gen-empty");
        slot.el.innerHTML = "<style>" + (s.css || "").replace(/<\/style/gi, "<\\/style") + '</style><section data-agent-section="' + esc(s.id) + '" id="' + esc(s.id) + '"><div class="container"><div class="gen-parts">' +
          s.parts.map((p) => '<div class="gen-part' + (p.wide ? " gen-wide" : "") + '" data-agent-part="' + esc(p.id) + '"></div>').join("") + "</div></div></section>";
        slot.cells = {};
      }
      for (const p of s.parts) {
        const html = (p.html || "").replace(/^\s*` + "```" + String.raw`[a-z]*\s*/i, "").replace(/\s*` + "```" + String.raw`\s*$/i, "").replace(/<script[\s\S]*?(<\/script>|$)/gi, "");
        if (slot.cells[p.id] === html) continue;
        slot.cells[p.id] = html;
        const cell = slot.el.querySelector('[data-agent-part="' + CSS.escape(p.id) + '"]');
        if (cell) cell.innerHTML = html;
        if (p.status === "writing") slot.grewAt = performance.now();
      }
    }
    slot.el.dataset.status = s.status;
  });
  const busy = new Set(d.sections.flatMap((s) => s.parts.filter((p) => p.status === "writing").map((p) => p.agent)));
  dots.innerHTML = Array.from({ length: team }, (_, i) => '<i class="' + (busy.has(i + 1) ? "on" : "") + '" style="background:' + color(i + 1) + '"></i>').join("");
}
addEventListener("message", (e) => e.data && e.data.type === "${BUILD_MESSAGE}" && apply(e.data));

/** The element an agent is writing now: the deepest last element of its part (skipping style and script). */
function writingAt(el) {
  let n = el;
  for (;;) {
    let c = n.lastElementChild;
    while (c && /^(STYLE|SCRIPT)$/.test(c.tagName)) c = c.previousElementSibling;
    if (!c) return n;
    n = c;
  }
}
const partEl = (slot, id) => slot.el.querySelector('[data-agent-part="' + CSS.escape(id) + '"]');

// Following the team: the view keeps the part being written in sight, and stops for a while when the
// person scrolls themselves.
const PAUSE_MS = 8000;
let pausedUntil = 0;
const pause = () => (pausedUntil = performance.now() + PAUSE_MS);
addEventListener("wheel", pause, { passive: true });
addEventListener("touchmove", pause, { passive: true });
addEventListener("keydown", (e) => /^(Arrow|Page|Home|End| )/.test(e.key) && pause());
// Where the view goes: the section being built, placed whole in view while it fits; once it's taller
// than the screen, the line the agents are writing on (kept in the lower part of the view, without
// losing the agent furthest behind). It moves in calm, eased glides and only when that spot would
// otherwise leave the view, not after every cursor twitch.
let viewY = null, gliding = false;
function follow(now, f) {
  if ((phase !== "building" && phase !== "planning" && phase !== "reviewing") || now < pausedUntil || !f) { viewY = null; gliding = false; return; }
  const H = innerHeight, maxY = Math.max(0, document.documentElement.scrollHeight - H);
  if (viewY == null || Math.abs(viewY - scrollY) > 4) viewY = scrollY;
  const top = viewY + f.top, height = f.bottom - f.top;
  let target;
  if (height <= H * 0.8 || !f.fronts.length) target = top - Math.min(H * 0.12, Math.max(16, (H - height) / 2));
  else {
    const lo = viewY + Math.max(...f.fronts), hi = viewY + Math.min(...f.fronts);
    target = Math.max(top - 16, Math.min(lo - H * 0.7, hi - H * 0.2));
  }
  target = Math.max(0, Math.min(maxY, target));
  const gap = target - viewY;
  if (!gliding && Math.abs(gap) > H * 0.08) gliding = true;
  if (!gliding) return;
  if (Math.abs(gap) < 1.5) { gliding = false; return; }
  // Eased: quick to start, slows as it arrives, never faster than a comfortable reading pace.
  const step = Math.sign(gap) * Math.min(Math.abs(gap) * 0.045 + 0.4, 8 + Math.abs(gap) / 90);
  viewY += Math.abs(step) > Math.abs(gap) ? gap : step;
  // "instant": the page's own CSS may ask for smooth scrolling, which would restart every frame and crawl.
  window.scrollTo({ top: viewY, behavior: "instant" });
}

function cursor(x, y, c, label, alpha) {
  cx.save();
  cx.globalAlpha = alpha == null ? 1 : alpha;
  cx.translate(x, y);
  cx.beginPath();
  cx.moveTo(0, 0); cx.lineTo(0, 16); cx.lineTo(4.3, 12.2); cx.lineTo(7.4, 18.6); cx.lineTo(10, 17.4); cx.lineTo(7, 11.3); cx.lineTo(12.2, 11.3); cx.closePath();
  cx.fillStyle = c; cx.strokeStyle = "rgba(0,0,0,.55)"; cx.lineWidth = 1.2; cx.shadowColor = "rgba(0,0,0,.35)"; cx.shadowBlur = 4;
  cx.fill(); cx.shadowBlur = 0; cx.stroke();
  if (label) {
    cx.font = "600 11px ui-sans-serif,system-ui,sans-serif";
    const w = cx.measureText(label).width + 12;
    cx.fillStyle = c; cx.beginPath(); cx.roundRect ? cx.roundRect(12, 16, w, 18, 9) : cx.rect(12, 16, w, 18); cx.fill();
    cx.fillStyle = c === "#ffffff" || c === "#ffd23f" || c === "#a3e635" || c === "#5ef2ff" ? "#111" : "#fff"; cx.fillText(label, 18, 29);
  }
  cx.restore();
}

function frame(now) {
  const W = innerWidth, H = innerHeight;
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  cx.clearRect(0, 0, W, H);
  let writing = 0, done = 0;
  const fronts = [], seen = new Set();
  let focus = null, next = null;
  for (const id of order) {
    const s = slots.get(id);
    if (!s) continue;
    if (s.status === "done") done++;
    const r = s.el.getBoundingClientRect();
    if (!next && s.status !== "done" && s.status !== "failed") next = r;
    if (s.planning) {
      // The planner, splitting this section into parts while the team builds the one above.
      const t = now / 1000, px = r.left + r.width / 2 + Math.cos(t * 1.3) * Math.min(160, r.width / 3), py = r.top + r.height / 2 + Math.sin(t * 1.7) * Math.min(50, r.height / 4);
      const a = agents.get(0) || { x: px, y: py };
      a.x += (px - a.x) * 0.15; a.y += (py - a.y) * 0.15;
      agents.set(0, a);
      seen.add(0);
      writing++;
      cursor(a.x, a.y, COLORS[3], "Planner agent · planning " + s.name, 1);
    }
    if (s.status === "writing") {
      if (!focus) focus = { top: r.top, bottom: r.bottom, fronts };
      // The section the team is on: one frame round it, then each agent at its own part.
      cx.setLineDash([6, 4]); cx.strokeStyle = TEAM; cx.lineWidth = 1.5; cx.strokeRect(r.left + 4.5, r.top + 4.5, Math.max(0, r.width - 9), Math.max(0, r.height - 9)); cx.setLineDash([]);
      cx.font = "600 11px ui-sans-serif,system-ui,sans-serif";
      const tl = (phase === "reviewing" ? "Reviewing: " : "The team is on: ") + s.name, tw = cx.measureText(tl).width + 12, ty = Math.max(2, r.top + 6);
      cx.fillStyle = TEAM; cx.fillRect(r.left + 6, ty, tw, 18); cx.fillStyle = "#111"; cx.fillText(tl, r.left + 12, ty + 13);
      for (const p of s.parts || []) {
        if (p.status !== "writing") continue;
        writing++;
        const pe = partEl(s, p.id) || s.el;
        const at = writingAt(pe), ar = at.getBoundingClientRect(), pr = pe.getBoundingClientRect();
        const box = ar.width && ar.height ? ar : pr;
        const tx = box.width ? Math.min(box.right - 6, box.left + Math.max(12, box.width * 0.85)) : r.left + r.width / 2;
        const ty2 = box.height ? box.bottom - 6 : pr.top + 20;
        fronts.push(ty2);
        if (ar.width && ar.height && at !== pe) {
          cx.strokeStyle = BLUE; cx.lineWidth = 1.5; cx.strokeRect(ar.left - 2.5, ar.top - 2.5, ar.width + 5, ar.height + 5);
          const tag = at.tagName.toLowerCase() + "  " + Math.round(ar.width) + "×" + Math.round(ar.height);
          cx.font = "600 10px ui-sans-serif,system-ui,sans-serif"; const gw = cx.measureText(tag).width + 10;
          const gy = ar.top - 19 < 2 ? ar.bottom + 4 : ar.top - 19;
          cx.fillStyle = BLUE; cx.fillRect(ar.left - 2.5, gy, gw, 15); cx.fillStyle = "#fff"; cx.fillText(tag, ar.left + 2.5, gy + 11);
        }
        // Its own grid cell, in its colour.
        if (pr.width && pr.height) { cx.strokeStyle = color(p.agent); cx.globalAlpha = 0.6; cx.lineWidth = 1; cx.strokeRect(pr.left + 0.5, pr.top + 0.5, pr.width - 1, pr.height - 1); cx.globalAlpha = 1; }
        const a = agents.get(p.agent) || { x: W / 2, y: H - 40 };
        a.x += (tx - a.x) * 0.18; a.y += (ty2 - a.y) * 0.18; a.idle = false;
        agents.set(p.agent, a);
        seen.add(p.agent);
        cursor(a.x, a.y, color(p.agent), "Agent " + p.agent + " · " + p.id, 1);
      }
    } else if (s.status === "done" && now - s.doneAt < 2500) {
      const k = 1 - (now - s.doneAt) / 2500;
      cx.globalAlpha = k; cx.strokeStyle = GREEN; cx.lineWidth = 2; cx.strokeRect(r.left + 3, r.top + 3, Math.max(0, r.width - 6), Math.max(0, r.height - 6));
      cx.font = "600 11px ui-sans-serif,system-ui,sans-serif"; const label = "✓ The team finished " + s.name, lw = cx.measureText(label).width + 12;
      cx.fillStyle = GREEN; cx.fillRect(r.left + 3, Math.max(2, r.top + 3), lw, 18); cx.fillStyle = "#fff"; cx.fillText(label, r.left + 9, Math.max(2, r.top + 3) + 13);
      cx.globalAlpha = 1;
    }
  }
  // Agents between parts (theirs is done, the next section hasn't started): still on the page, waiting for the others.
  for (const [n, a] of agents) if (n && !seen.has(n)) cursor(a.x, a.y, color(n), "", 0.45);
  if (phase === "building" || phase === "reviewing") follow(now, focus || (next ? { top: next.top, bottom: next.bottom, fronts: [] } : null));
  if (phase === "planning") {
    // The planner, at what it's writing in its plan (or circling while it reads the brief).
    const t = now / 1000;
    let tx = W / 2 + Math.cos(t * 1.3) * 120, ty = H / 2 + Math.sin(t * 1.7) * 70;
    if (planShown) {
      const at = writingAt(planning), ar = at.getBoundingClientRect();
      if (ar.width && ar.height) { tx = Math.min(ar.right - 8, ar.left + ar.width * 0.8); ty = ar.bottom - 6; fronts.push(ty); }
    }
    const a = agents.get(0) || { x: tx, y: ty };
    a.x += (tx - a.x) * 0.15; a.y += (ty - a.y) * 0.15;
    agents.set(0, a);
    cursor(a.x, a.y, COLORS[3], "Planner agent", 1);
    writing = 1;
    const pr = planning.getBoundingClientRect();
    follow(now, { top: pr.top, bottom: Math.max(pr.top + 1, pr.bottom - 120), fronts });
  } else if (agents.has(0) && !seen.has(0)) agents.delete(0);
  const layers = root.querySelectorAll("*:not(style):not(script)").length;
  hudA.textContent = writing + (writing === 1 ? " agent working" : " agents working");
  hudL.textContent = layers + " layers";
  hudS.textContent = order.length ? done + " / " + order.length + " sections" : "";
  hudP.textContent = phase === "building" && now < pausedUntil ? "Paused: you scrolled" : PHASE[phase] || phase;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
})();`;
