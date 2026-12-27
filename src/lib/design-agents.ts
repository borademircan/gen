import type { ClaudeUsage } from "@/lib/claude-cli";
import { layerSchema, plainText, type DesignDoc, type Fill, type Layer, fillSchema } from "@/lib/design-doc";

// Designs built by a team of agents (lib/design-team.ts), the way webpages are (lib/webpages/agents.ts).
// A planner agent outlines the design: its look and its pages. Then, page by page, it splits the
// page into zones (a headline block, a picture area, a price badge…), each with its box on the
// canvas, and the whole team draws one page at a time: every agent fills one zone with layers at the
// same moment, one layer per line, so each layer lands on the canvas as soon as it's written. While
// the team draws a page, the planner already splits the next one. Pure helpers and in-memory state.

export type ZonePlan = { id: string; name: string; brief: string; x: number; y: number; w: number; h: number };
export type PagePlan = { id: string; name: string; brief: string; background?: Fill; zones: ZonePlan[] };
/** What every page shares: a header band at the top and a footer band at the bottom (px), drawn once. */
export type FramePlan = { header: string; footer: string; top: number; bottom: number };
export type DesignPlan = { name: string; look: string; width: number; height: number; background?: Fill; frame?: FramePlan; pages: PagePlan[] };

export type WorkStatus = "waiting" | "writing" | "done" | "failed";
export type BuildZone = ZonePlan & { agent: number; status: WorkStatus; layers: Layer[] };
export type BuildPage = Omit<PagePlan, "zones"> & { status: WorkStatus; planning?: boolean; zones: BuildZone[] };
export type DesignBuild = {
  phase: "planning" | "building" | "done" | "failed";
  name: string;
  width: number;
  height: number;
  agents: number;
  startedAt: number;
  error?: string;
  /** While planning: the outline as written so far. */
  planText?: string;
  brief: string;
  /** The background of every page that doesn't set its own. */
  background?: Fill;
  /** The frame every page shares (header, footer, page number, motifs), as drawn so far; its text may hold {n} and {N}. */
  frame?: Layer[];
  frameStatus?: WorkStatus;
  pages: BuildPage[];
  /** The tokens the team has used so far. */
  usage?: ClaudeUsage;
};

export const MIN_DESIGN_AGENTS = 2;
export const MAX_DESIGN_AGENTS = 8;
export const MAX_TEAM_PAGES = 10;
/** The most layers one agent may put in its zone. */
const MAX_ZONE_LAYERS = 90;

const g = globalThis as typeof globalThis & { __designBuilds?: Map<string, DesignBuild> };
const builds = (g.__designBuilds ??= new Map<string, DesignBuild>());
export const getDesignBuild = (id: string): DesignBuild | null => builds.get(id) ?? null;
export function setDesignBuild(id: string, b: DesignBuild) {
  builds.set(id, b);
  if (b.phase === "done" || b.phase === "failed") setTimeout(() => builds.get(id) === b && builds.delete(id), 10 * 60_000).unref?.();
}
export const isBuilding = (b: DesignBuild | null) => !!b && (b.phase === "planning" || b.phase === "building");

const LAYERS = `Write each layer as ONE short line: a type, its numbers, then key=value settings (no spaces inside a value). Coordinates are pixels of the finished image from its top-left. Colours are hex (#rgb, #rrggbb, #rrggbbaa).
rect X Y W H fill=… r=24 border=2,#hex[,dashed|dotted]
ellipse X Y W H fill=… border=…
poly X Y W H sides=3 fill=…          (a triangle; sides 3–24)
star X Y W H points=5 inner=0.5 fill=…
line X1 Y1 X2 Y2 color=#hex width=6 style=dashed cap=round arrow=end|start|both
text X Y W [H] size=64 weight=800 font=sans|serif|mono color=#hex accent=#hex align=left|center|right valign=middle lh=1.1 ls=2 upper italic bg=… pad=12,24 r=999 fit=content stroke=3,#000 | The words, {accent words}, **bold** (\\n for a new line)
A fill is a colour, lin(ANGLE,#c1,#c2[,#c3…]) (ANGLE 180 = top to bottom, 90 = left to right) or rad(#c1,#c2[,…]). Any layer may also have op=0.8 (opacity), rot=15 (degrees) and shadow=X,Y,BLUR,#color.
text: W is where it wraps; give a size that fits the words in few lines. bg with fit=content makes a pill or highlight behind the words. A sentence with a word in another colour is ONE text layer: put the word in {braces} and set accent=#hex ("text … accent=#ffd27a | Tools let it {act}."); **words** are bold. Never build one sentence or label from several text layers placed side by side.
Example:
rect 0 0 1080 1350 fill=lin(180,#0f1b33,#1d2a4d)
ellipse 640 120 360 360 fill=#ffd27a op=0.9 shadow=0,0,60,#ffd27a66
text 80 560 920 size=96 weight=800 font=serif color=#f5efe6 lh=1.05 | Tired of\\nlying awake?
text 80 1180 400 size=28 weight=700 color=#1d2a4d bg=#ffd27a pad=14,28 r=999 fit=content | Swipe for tips →`;

/** The planner's first, quick step: the design's look and its pages (with the first page's zones). */
export function designPlannerSystem(agents: number, width: number, height: number, pages: number): string {
  return [
    `You are the lead agent of a team of ${agents} agents that draws a design together (a social post, a carousel, a poster, a slide…) on a ${width}×${height} px canvas${pages > 1 ? `, ${pages} pages long (a carousel)` : ""}. Right now you outline it, quickly.`,
    'Reply with ONLY a JSON object, no explanation and no code fences: {"name": "...", "look": "...", "background": "#hex or a gradient", "frame": {"header": "...", "footer": "...", "top": 170, "bottom": 150}, "pages": [{"name": "...", "brief": "...", "background": optional, "zones": [...]}]}',
    `- frame: what every page shares, so the ${pages > 1 ? "pages read as one series" : "design looks finished"}: header: what sits in the top band (e.g. a series label on the left, the page number on the right); footer: what sits in the bottom band (a brand or name, a swipe cue). top and bottom: the bands' heights in px. It's drawn once, for every page; the zones fill the space between the bands.`,
    "- name: a short name for the design. look: the visual system in a few sentences every agent follows: the palette as hex colours (background, text, accent…), which font (sans, serif or mono) and weights for headlines and body, the type sizes in px, the corner style, the mood.",
    `- pages: exactly ${pages} page${pages > 1 ? "s, in order (a hook first, a call to action last)" : ""}. brief: what the page says and shows, with the real copy (headline, lines, numbers, names).`,
    `- zones: only for the FIRST page (the planner splits the others later): 2 to ${agents} zones, one per agent, in reading order, for the content between the frame's bands (not the header, footer or page number: the frame has those). Each is {"id": "headline", "name": "Headline", "brief": "exactly what to draw there, with the copy", "x", "y", "w", "h"} with its box in canvas pixels; zones don't overlap. Leave a margin of at least ${Math.round(Math.min(width, height) * 0.06)} px at the sides for text.`,
    "There are no photos or pictures: everything is drawn with shapes, lines and text. Be quick and decisive: the team is waiting for this outline.",
  ].join("\n");
}

/** Splitting one page into zones, while the team draws the page before it. */
export function zonePlannerSystem(plan: DesignPlan, agents: number): string {
  const pages = plan.pages.map((p, i) => `${i + 1}. ${p.name}: ${p.brief}`).join("\n");
  return [
    `You are the lead agent of a team of ${agents} agents drawing a design on a ${plan.width}×${plan.height} px canvas, one page at a time: every agent fills one zone of the page at the same moment. You outlined it; now you split one page into zones while the team draws the page before it.`,
    `The design: ${plan.name}. The look: ${plan.look}\nIts pages:\n${pages}`,
    `Reply with ONLY a JSON object, no explanation and no code fences: {"zones": [{"id": "headline", "name": "Headline", "brief": "...", "x", "y", "w", "h"}]}: 2 to ${agents} zones, one per agent, in reading order. brief: exactly what to draw there, with the copy. The box is in canvas pixels; zones don't overlap.${plan.frame ? ` Every page has a frame drawn for it (header band: the top ${plan.frame.top} px: ${plan.frame.header}; footer band: the bottom ${plan.frame.bottom} px: ${plan.frame.footer}): put the zones between y ${plan.frame.top} and y ${plan.height - plan.frame.bottom}, and don't plan a header, footer or page number.` : ""} Keep the same layout system as the other pages (margins, where the headline sits), so the pages read as a set.`,
    "Be quick: the team starts on this page as soon as the one before it is done.",
  ].join("\n\n");
}

export const zonePlanPrompt = (p: PagePlan, i: number) => `Split page ${i + 1} now: ${p.name}. ${p.brief}`;

/** What one agent is told: the design, its page, the team's zones, and its own. */
/** A layer as one short line (the format the agents write), so other agents can read what's been drawn. */
export function layerLine(l: Layer): string {
  const f = (v: unknown): string => {
    if (typeof v === "string") return v;
    const g = v as { type?: string; angle?: number; stops?: { color: string }[] } | null;
    if (!g?.stops) return "";
    return `${g.type === "radial" ? "rad(" : `lin(${g.angle ?? 180},`}${g.stops.map((x) => x.color).join(",")})`;
  };
  const r = (n: number) => Math.round(n);
  const extra = [l.opacity !== 1 ? `op=${l.opacity}` : "", l.rotation ? `rot=${l.rotation}` : ""].filter(Boolean);
  if (l.type === "line") return [`line ${r(l.x1)} ${r(l.y1)} ${r(l.x2)} ${r(l.y2)} color=${l.color} width=${l.width}`, l.style !== "solid" ? `style=${l.style}` : "", ...extra].filter(Boolean).join(" ");
  if (l.type === "text")
    return [`text ${r(l.x)} ${r(l.y)} ${r(l.w)}${l.h !== undefined ? ` ${r(l.h)}` : ""} size=${l.size} weight=${l.weight} font=${l.font} color=${l.color}`, l.align !== "left" ? `align=${l.align}` : "", l.uppercase ? "upper" : "", l.accent ? `accent=${l.accent}` : "", l.background ? `bg=${f(l.background)}` : "", ...extra].filter(Boolean).join(" ") + ` | ${l.text.replace(/\n/g, "\\n").slice(0, 80)}`;
  const kind = l.type === "polygon" ? (l.star ? "star" : "poly") : l.type;
  const fill = "fill" in l && l.fill ? `fill=${f(l.fill)}` : "";
  const radius = "radius" in l && l.radius ? `r=${Array.isArray(l.radius) ? l.radius.join(",") : l.radius}` : "";
  const border = "border" in l && l.border ? `border=${l.border.width},${l.border.color}` : "";
  return [`${kind} ${r(l.x)} ${r(l.y)} ${r(l.w)} ${r(l.h)}`, fill, radius, border, ...extra].filter(Boolean).join(" ");
}

/** What's drawn so far, for an agent's context: the page before (how the design looks) and the zones around its own. */
export type ZoneContext = { before?: { page: number; layers: Layer[] }; around: { zone: string; layers: Layer[] }[] };

export function zoneSystem(plan: DesignPlan, page: PagePlan, pageIndex: number, z: ZonePlan, ctx?: ZoneContext): string {
  const team = page.zones.map((x, i) => `- ${x.id} (agent ${i + 1}): box ${x.x},${x.y} ${x.w}×${x.h}: ${x.brief}`).join("\n");
  return [
    `You are one agent in a team drawing a design on a ${plan.width}×${plan.height} px canvas. The whole team is drawing page ${pageIndex + 1} of ${plan.pages.length} right now, each agent one zone at the same time; you draw only your zone.`,
    `The design: ${plan.name}. The look, which you follow exactly: ${plan.look}`,
    `This page: ${page.name}. ${page.brief}\nIts background: ${JSON.stringify(page.background ?? plan.background ?? "#ffffff")}\nThe team's zones, bottom of the stack first:\n${team}`,
    ...(plan.frame ? [`Every page already has its frame (the header band at the top: ${plan.frame.header}; the footer band at the bottom: ${plan.frame.footer}; and the background). Don't draw a background, header, footer, page number or brand mark: only your zone's content.`] : []),
    `Your zone: ${z.id}, box x ${z.x}, y ${z.y}, ${z.w}×${z.h} px. ${z.brief}\nEvery coordinate you write is on the whole canvas (not inside your box): x from ${z.x} to ${z.x + z.w}, y from ${z.y} to ${z.y + z.h}. Use the whole box: lay your content out to fill it sensibly, not crammed in a corner.`,
    ...(ctx?.before?.layers.length
      ? [`Page ${ctx.before.page + 1}, as the team has drawn it so far. Match its style exactly where your zone does the same job (headline sizes and weights, card shapes, number and icon styles, spacing), so the pages read as one series:\n${ctx.before.layers.slice(0, 70).map(layerLine).join("\n")}`]
      : []),
    ...(ctx?.around.some((a) => a.layers.length)
      ? [`Already drawn on this page around your zone (don't overlap it; line up with it):\n${ctx.around.filter((a) => a.layers.length).map((a) => `${a.zone}:\n${a.layers.slice(0, 30).map(layerLine).join("\n")}`).join("\n")}`]
      : []),
    LAYERS,
    `Reply with ONLY your layers, one per line in that format (no code fences, no other text), bottom first, up to ${MAX_ZONE_LAYERS}. Finish everything your zone needs (every label and every piece of copy): don't stop halfway. Stay inside your box (a backdrop may fill it edge to edge). Text must fit: give text layers a width inside the box and a size that fits the words on few lines. No image layers. Real copy, never lorem ipsum.`,
  ].join("\n\n");
}

const slug = (v: unknown, fallback: string) => {
  let id = String(v ?? "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || fallback;
  if (!/^[a-z]/.test(id)) id = `z-${id}`;
  return id.slice(0, 24);
};

function readJson(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const v = JSON.parse(text.slice(start, end + 1));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const fill = (v: unknown): Fill | undefined => {
  const f = fillSchema.safeParse(v);
  return f.success ? f.data : undefined;
};

/** Zones in the planner's reply, kept on the canvas; empty when there are none. */
export function parseZones(list: unknown, agents: number, width: number, height: number): ZonePlan[] {
  const ids = new Set<string>();
  const n = (v: unknown, lo: number, hi: number, d: number) => {
    const x = Number(v);
    return Number.isFinite(x) ? Math.round(Math.max(lo, Math.min(hi, x))) : d;
  };
  return (Array.isArray(list) ? list : []).slice(0, Math.max(MIN_DESIGN_AGENTS, Math.min(MAX_DESIGN_AGENTS, agents))).map((raw, i) => {
    const z = (raw ?? {}) as Record<string, unknown>;
    let id = slug(z.id, `zone-${i + 1}`);
    while (ids.has(id)) id = `${id}-${i + 1}`;
    ids.add(id);
    const x = n(z.x, 0, width - 16, 0);
    const y = n(z.y, 0, height - 16, 0);
    return { id, name: String(z.name ?? id).slice(0, 40), brief: String(z.brief ?? "").slice(0, 1000), x, y, w: n(z.w, 16, width - x, width - x), h: n(z.h, 16, height - y, height - y) };
  });
}

/** The outline in the planner's reply; throws a readable error when it isn't usable. */
export function parseDesignPlan(text: string, agents: number, width: number, height: number, pages: number): DesignPlan {
  const o = readJson(text);
  if (!o) throw new Error("The planner agent's plan couldn't be read. Try again or reword the prompt.");
  const list = (Array.isArray(o.pages) ? o.pages : []).slice(0, Math.min(MAX_TEAM_PAGES, pages));
  if (!list.length) throw new Error("The planner agent didn't plan any pages. Try again with more detail.");
  return {
    name: String(o.name ?? "Untitled design").trim().slice(0, 80) || "Untitled design",
    look: String(o.look ?? "").slice(0, 2000),
    width,
    height,
    background: fill(o.background),
    frame: parseFrame(o.frame, height),
    pages: list.map((raw, i) => {
      const p = (raw ?? {}) as Record<string, unknown>;
      return { id: `page-${i + 1}`, name: String(p.name ?? `Page ${i + 1}`).slice(0, 80), brief: String(p.brief ?? "").slice(0, 1500), background: fill(p.background), zones: i === 0 ? parseZones(p.zones, agents, width, height) : [] };
    }),
  };
}

function parseFrame(v: unknown, height: number): FramePlan | undefined {
  if (!v || typeof v !== "object") return undefined;
  const f = v as Record<string, unknown>;
  const band = (x: unknown, d: number) => Math.round(Math.max(0, Math.min(height * 0.25, Number.isFinite(Number(x)) ? Number(x) : d)));
  return { header: String(f.header ?? "").slice(0, 400), footer: String(f.footer ?? "").slice(0, 400), top: band(f.top, height * 0.12), bottom: band(f.bottom, height * 0.1) };
}

/** Drawing the frame every page shares: once, with {n} and {N} for the page number and count. */
export function frameSystem(plan: DesignPlan): string {
  const f = plan.frame!;
  return [
    `You are one agent in a team drawing a ${plan.pages.length > 1 ? `${plan.pages.length}-page carousel` : "design"} on a ${plan.width}×${plan.height} px canvas. You draw its FRAME: what every page shares, drawn once and put under every page's content. The other agents draw each page's content between the bands.`,
    `The design: ${plan.name}. The look, which you follow exactly: ${plan.look}\nThe pages: ${plan.pages.map((p, i) => `${i + 1}. ${p.name}`).join("; ")}\nThe background (already there): ${JSON.stringify(plan.background ?? "#ffffff")}`,
    `Draw: the header band (y 0 to ${f.top}): ${f.header}. The footer band (y ${plan.height - f.bottom} to ${plan.height}): ${f.footer}. If the look calls for it, a few quiet background motifs anywhere (low opacity, behind the content), but nothing that would get in the way of text between the bands.`,
    "In text, write {n} for the page number and {N} for the page count (e.g. \"{n} / {N}\"); they're filled in for each page. Keep text at least 60 px from the sides.",
    LAYERS,
    "Reply with ONLY the frame's layers, one per line in that format (no code fences, no other text), bottom first, up to 30.",
  ].join("\n\n");
}

/** The frame's layers for one page: its number in the text, and ids of its own. */
export function framedLayers(frame: Layer[] | undefined, page: number, pages: number): Layer[] {
  return (frame ?? []).map((l, i) => {
    const id = `p${page + 1}-frame-${i + 1}`;
    return l.type === "text" ? { ...l, id, text: l.text.replace(/\{n\}/g, String(page + 1)).replace(/\{N\}/g, String(pages)) } : { ...l, id };
  });
}

/** A page's zones from the zone planner; one zone, the whole canvas, when they can't be read. */
export function parsePageZones(text: string, agents: number, plan: DesignPlan, page: PagePlan): ZonePlan[] {
  const zones = parseZones(readJson(text)?.zones, agents, plan.width, plan.height);
  return zones.length ? zones : [{ id: "page", name: page.name, brief: page.brief, x: 0, y: 0, w: plan.width, h: plan.height }];
}

type Box = { x: number; y: number; w: number; h: number };

/** A fill in the short format: a colour, lin(angle,#a,#b,…) or rad(#a,#b,…). */
function shortFill(v: string): unknown {
  const m = v.match(/^(lin|rad)\((.*)\)$/i);
  if (!m) return v;
  const parts = m[2].split(",").map((x) => x.trim()).filter(Boolean);
  const angle = m[1].toLowerCase() === "lin" && /^-?\d+(\.\d+)?$/.test(parts[0] ?? "") ? Number(parts.shift()) : 180;
  const colors = parts.map((p) => p.split("@"));
  if (colors.length < 2) return colors[0]?.[0];
  return {
    type: m[1].toLowerCase() === "lin" ? "linear" : "radial",
    angle,
    stops: colors.slice(0, 8).map(([color, at], i, all) => ({ color, at: at !== undefined && Number.isFinite(Number(at)) ? Math.max(0, Math.min(1, Number(at))) : i / (all.length - 1) })),
  };
}

const nums = (v: string) => v.split(",").map(Number);

/** One layer in the short format (see LAYERS), as the layer object it stands for; null if it isn't one. */
export function shortLayer(line: string, zone?: Box): Record<string, unknown> | null {
  const bar = line.indexOf(" | ");
  const head = (bar >= 0 ? line.slice(0, bar) : line).trim();
  const words = bar >= 0 ? line.slice(bar + 3).replace(/\\n/g, "\n") : undefined;
  const tokens = head.split(/\s+/);
  const kind = (tokens.shift() ?? "").toLowerCase();
  const pos: number[] = [];
  const kv: Record<string, string | true> = {};
  for (const t of tokens) {
    const eq = t.indexOf("=");
    if (eq > 0) kv[t.slice(0, eq).toLowerCase()] = t.slice(eq + 1).replace(/^["']|["']$/g, "");
    else if (/^-?\d+(\.\d+)?$/.test(t)) pos.push(Number(t));
    else kv[t.toLowerCase()] = true;
  }
  const num = (k: string) => (typeof kv[k] === "string" && Number.isFinite(Number(kv[k])) ? Number(kv[k]) : undefined);
  const str = (k: string) => (typeof kv[k] === "string" ? (kv[k] as string) : undefined);
  const o: Record<string, unknown> = {};
  const common = () => {
    if (num("op") !== undefined) o.opacity = num("op");
    if (num("rot") !== undefined) o.rotation = num("rot");
    const sh = str("shadow");
    if (sh) {
      const [x, y, blur, color, spread] = sh.split(",");
      o.shadow = { x: Number(x) || 0, y: Number(y) || 0, blur: Number(blur) || 0, ...(color ? { color } : {}), ...(spread ? { spread: Number(spread) || 0 } : {}) };
    }
    const bd = str("border");
    if (bd) {
      const [width, color, style] = bd.split(",");
      o.border = { width: Number(width) || 1, color: color || "#000000", ...(style ? { style } : {}) };
    }
    if (str("r")) {
      const r = nums(str("r")!);
      o.radius = r.length === 4 ? r : r[0] || 0;
    }
    if (str("name")) o.name = str("name");
  };
  const box = () => {
    const [x, y, w, h] = pos;
    Object.assign(o, { x: x ?? zone?.x ?? 0, y: y ?? zone?.y ?? 0, w: w ?? zone?.w ?? 100, h: h ?? w ?? zone?.h ?? 100 });
  };
  if (kind === "rect" || kind === "box") {
    o.type = "rect";
    box();
  } else if (kind === "ellipse" || kind === "circle" || kind === "oval") {
    o.type = "ellipse";
    box();
  } else if (kind === "poly" || kind === "polygon" || kind === "triangle") {
    o.type = "polygon";
    box();
    o.sides = num("sides") ?? 3;
  } else if (kind === "star") {
    o.type = "polygon";
    box();
    Object.assign(o, { star: true, sides: num("points") ?? num("sides") ?? 5, ...(num("inner") !== undefined ? { innerRatio: num("inner") } : {}) });
  } else if (kind === "line" || kind === "arrow") {
    const [x1, y1, x2, y2] = pos;
    if (x2 === undefined || y2 === undefined) return null;
    const arrow = str("arrow") ?? (kind === "arrow" ? "end" : undefined);
    Object.assign(o, { type: "line", x1, y1, x2, y2, ...(str("color") ? { color: str("color") } : {}), ...(num("width") !== undefined ? { width: num("width") } : {}), ...(str("style") ? { style: str("style") } : {}), ...(str("cap") ? { cap: str("cap") } : {}), arrowStart: arrow === "start" || arrow === "both", arrowEnd: arrow === "end" || arrow === "both" });
    common();
    delete o.radius;
    return o;
  } else if (kind === "image") {
    // Library images (the Assistant's designs; the team has none): image X Y W H asset=ID fit=cover focus=0.5,0.3 flip
    const asset = str("asset");
    if (!asset) return null;
    o.type = "image";
    box();
    o.assetId = asset;
    if (str("fit")) o.fit = str("fit");
    if (str("focus")) {
      const [fx, fy] = nums(str("focus")!);
      Object.assign(o, { ...(Number.isFinite(fx) ? { focusX: fx } : {}), ...(Number.isFinite(fy) ? { focusY: fy } : {}) });
    }
    if (kv.flip) o.flipX = true;
    common();
    return o;
  } else if (kind === "text") {
    if (!words) return null;
    const [x, y, w, h] = pos;
    const left = x ?? zone?.x ?? 0;
    Object.assign(o, { type: "text", text: words, x: left, y: y ?? zone?.y ?? 0, w: w ?? (zone ? Math.max(40, zone.x + zone.w - left) : 600), ...(h !== undefined ? { h } : {}) });
    for (const [k, key] of [["size", "size"], ["weight", "weight"], ["lh", "lineHeight"], ["ls", "letterSpacing"]] as const) if (num(k) !== undefined) o[key] = num(k);
    for (const k of ["font", "color", "align", "valign", "fit", "accent"] as const) if (str(k)) o[k] = str(k);
    if (kv.upper) o.uppercase = true;
    if (kv.italic) o.italic = true;
    if (str("bg")) o.background = shortFill(str("bg")!);
    if (str("pad")) {
      const p = nums(str("pad")!);
      o.padding = p.length > 1 ? [p[0] || 0, p[1] || 0] : p[0] || 0;
    }
    if (str("stroke")) {
      const [width, color] = str("stroke")!.split(",");
      o.stroke = { width: Number(width) || 1, color: color || "#000000" };
    }
    common();
    return o;
  } else return null;
  if (str("fill")) o.fill = shortFill(str("fill")!);
  common();
  if (o.type === "ellipse" || o.type === "polygon") delete o.radius;
  return o;
}

/**
 * The layers in what an agent has written so far: every complete line that is a layer (the line
 * being written waits for its end), in the short format or as JSON. Ids are given here, from the
 * zone's id, so they're unique across the design. Image layers aren't allowed (the team has no pictures).
 */
export function zoneLayers(text: string, zoneId: string, done = false, zone?: Box): Layer[] {
  const lines = text.replace(/```[a-z]*/gi, "").split("\n");
  if (!done) lines.pop();
  const out: Layer[] = [];
  for (const line of lines) {
    const t = line.trim().replace(/,$/, "");
    if (!t || out.length >= MAX_ZONE_LAYERS) continue;
    let raw: unknown = null;
    if (t.startsWith("{")) {
      try {
        raw = JSON.parse(t);
      } catch {
        continue;
      }
      // A text layer written without its width wraps at the zone's edge.
      const r = raw as Record<string, unknown>;
      if (r && r.type === "text" && r.w === undefined && zone) r.w = Math.max(40, zone.x + zone.w - (Number(r.x) || zone.x));
    } else raw = shortLayer(t, zone);
    if (!raw || typeof raw !== "object" || (raw as { type?: unknown }).type === "image") continue;
    const l = layerSchema.safeParse({ ...(raw as object), id: `${zoneId}-${out.length + 1}` });
    if (l.success) out.push(l.data);
  }
  // Finished: text that would run past the bottom of the zone (into the zone below) is made smaller,
  // and the whole group is kept in the zone the plan gave it.
  if (!done || !zone) return out;
  const fitted = out.map((l) => (l.type === "text" ? fitText(l, zone) : l));
  // The frame's motifs may bleed off the canvas on purpose.
  return zoneId === "frame" ? fitted : fitGroup(fitted, zone);
}

/** Where a layer sits on the canvas (its box), roughly for text. */
export function layerBox(l: Layer): Box {
  if (l.type === "line") return { x: Math.min(l.x1, l.x2), y: Math.min(l.y1, l.y2), w: Math.abs(l.x2 - l.x1), h: Math.abs(l.y2 - l.y1) };
  if (l.type === "text") return { x: l.x, y: l.y, w: l.w, h: l.h ?? textHeight(l) };
  return { x: l.x, y: l.y, w: l.w, h: l.h };
}

/** A layer moved by (dx, dy) and scaled by k around (ox, oy). */
function moved(l: Layer, k: number, ox: number, oy: number, dx: number, dy: number): Layer {
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const X = (x: number) => r2(ox + (x - ox) * k + dx);
  const Y = (y: number) => r2(oy + (y - oy) * k + dy);
  const S = (v: number) => r2(v * k);
  if (l.type === "line") return { ...l, x1: X(l.x1), y1: Y(l.y1), x2: X(l.x2), y2: Y(l.y2), width: Math.max(0.5, S(l.width)) };
  const radius = "radius" in l ? (Array.isArray(l.radius) ? (l.radius.map(S) as [number, number, number, number]) : S(l.radius)) : undefined;
  if (l.type === "text") {
    const pad = Array.isArray(l.padding) ? ([S(l.padding[0]), S(l.padding[1])] as [number, number]) : S(l.padding);
    return { ...l, x: X(l.x), y: Y(l.y), w: S(l.w), ...(l.h !== undefined ? { h: S(l.h) } : {}), size: Math.max(4, S(l.size)), padding: pad, letterSpacing: S(l.letterSpacing), radius: radius as number };
  }
  return { ...l, x: X(l.x), y: Y(l.y), w: S(l.w), h: S(l.h), ...(radius !== undefined ? { radius } : {}) } as Layer;
}

/**
 * A zone's layers kept inside the zone the plan gave it: when what an agent drew spills out (it wrote
 * coordinates inside its box instead of on the canvas, or ran past the edges), the group is moved
 * back in, and made smaller if it's bigger than the zone. Within 3% of the box it's left as it is.
 */
export function fitGroup(layers: Layer[], zone: Box): Layer[] {
  if (!layers.length) return layers;
  // Faint decorations (glows, blobs) may spill over on purpose: where the content sits decides.
  const core = layers.filter((l) => l.opacity >= 0.5);
  const boxes = (core.length ? core : layers).map(layerBox);
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w));
  const y1 = Math.max(...boxes.map((b) => b.y + b.h));
  const slackX = zone.w * 0.03;
  const slackY = zone.h * 0.03;
  if (x0 >= zone.x - slackX && y0 >= zone.y - slackY && x1 <= zone.x + zone.w + slackX && y1 <= zone.y + zone.h + slackY) return layers;
  // Drawn as if the box's corner were (0, 0): moved to the box.
  const local = x0 >= -slackX && y0 >= -slackY && x1 <= zone.w + slackX && y1 <= zone.h + slackY && (zone.x > slackX || zone.y > slackY);
  if (local) return layers.map((l) => moved(l, 1, 0, 0, zone.x, zone.y));
  const k = Math.min(1, zone.w / Math.max(1, x1 - x0), zone.h / Math.max(1, y1 - y0));
  const w = (x1 - x0) * k;
  const h = (y1 - y0) * k;
  // Kept where it was as far as it can be, but inside.
  const nx = Math.max(zone.x, Math.min(zone.x + zone.w - w, x0));
  const ny = Math.max(zone.y, Math.min(zone.y + zone.h - h, y0));
  return layers.map((l) => moved(l, k, x0, y0, nx - x0, ny - y0));
}

/** About how many lines a text layer wraps to, and how tall it is (wrapping word by word). */
export function textHeight(l: Extract<Layer, { type: "text" }>, size = l.size): number {
  const em = (l.font === "mono" ? 0.62 : l.font === "serif" ? 0.58 : 0.56) * (l.weight >= 700 ? 1.06 : 1) * size + l.letterSpacing;
  const pad = Array.isArray(l.padding) ? l.padding : [l.padding, l.padding];
  const width = Math.max(1, l.w - (l.fit === "box" ? pad[1] * 2 : 0));
  let lines = 0;
  const words = plainText(l.text);
  for (const para of (l.uppercase ? words.toUpperCase() : words).split("\n")) {
    let line = 0;
    lines++;
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const w = word.length * em;
      if (line > 0 && line + em + w > width) {
        lines++;
        line = w;
      } else line += (line > 0 ? em : 0) + w;
    }
  }
  return lines * size * l.lineHeight + pad[0] * 2;
}

/** A text layer whose words would run past the bottom of its zone, with a size that fits (down to 60%). */
export function fitText(l: Extract<Layer, { type: "text" }>, zone: Box): Extract<Layer, { type: "text" }> {
  if (l.h !== undefined) return l;
  const room = zone.y + zone.h - l.y + 4;
  if (room <= 0 || textHeight(l) <= room) return l;
  let size = l.size;
  while (size > l.size * 0.6 && textHeight(l, size) > room) size *= 0.94;
  return { ...l, size: Math.round(Math.max(size, l.size * 0.6)) };
}

/** The design as it stands: every page with its zones' layers, in stack order. */
export function buildDoc(b: Pick<DesignBuild, "width" | "height" | "pages" | "frame">, fallback?: Fill): DesignDoc {
  return {
    width: b.width,
    height: b.height,
    pages: b.pages.map((p, i) => ({
      id: p.id,
      name: p.name,
      ...((p.background ?? fallback) !== undefined ? { background: p.background ?? fallback } : {}),
      layers: [...framedLayers(b.frame, i, b.pages.length), ...p.zones.flatMap((z) => z.layers)],
    })),
  };
}

/** Roughly where a layer ends on the canvas (bottom-right), for an agent's cursor. */
export function layerCorner(l: Layer): { x: number; y: number } {
  if (l.type === "line") return { x: Math.max(l.x1, l.x2), y: Math.max(l.y1, l.y2) };
  if (l.type === "text") {
    const perLine = Math.max(1, Math.floor(l.w / Math.max(1, l.size * 0.55)));
    const lines = l.text.split("\n").reduce((n, s) => n + Math.max(1, Math.ceil(s.length / perLine)), 0);
    return { x: l.x + l.w, y: l.y + (l.h ?? lines * l.size * l.lineHeight) };
  }
  return { x: l.x + l.w, y: l.y + l.h };
}
