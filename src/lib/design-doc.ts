import { z } from "zod";

// A design: a canvas of a fixed size and a stack of layers, first = bottom. Coordinates are pixels
// of the finished image. Every value is checked here (colours by pattern, fonts from a list, text
// escaped), because the Assistant writes designs too and the result is drawn in a browser.

export const MAX_LAYERS = 200;
export const MAX_SIDE = 4096;

/** Common sizes; any width and height up to MAX_SIDE also works. */
export const DESIGN_SIZES = {
  story: { label: "Story / Reel 9:16", width: 1080, height: 1920 },
  portrait: { label: "Portrait post 4:5", width: 1080, height: 1350 },
  square: { label: "Square post 1:1", width: 1080, height: 1080 },
  landscape: { label: "Landscape 16:9", width: 1920, height: 1080 },
} as const;

/** #rgb, #rrggbb or #rrggbbaa. */
const color = z.string().regex(/^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i, "Colours are hex, like #1d2a4d or #1d2a4dcc");
const pos = z.number().finite().min(-MAX_SIDE * 2).max(MAX_SIDE * 3);
const size = z.number().finite().min(0).max(MAX_SIDE * 3);

const stop = z.object({ color, at: z.number().min(0).max(1) });
const gradient = z.object({
  type: z.enum(["linear", "radial"]),
  /** Linear only: 0 = bottom to top, 90 = left to right, 180 = top to bottom. */
  angle: z.number().finite().default(180),
  stops: z.array(stop).min(2).max(8),
});
export const fillSchema = z.union([color, gradient]);
export type Fill = z.infer<typeof fillSchema>;

const border = z.object({ width: z.number().min(0).max(200), color, style: z.enum(["solid", "dashed", "dotted"]).default("solid") });
const shadow = z.object({
  x: z.number().min(-500).max(500).default(0),
  y: z.number().min(-500).max(500).default(8),
  blur: z.number().min(0).max(500).default(24),
  /** Boxes only (shapes with a background, images): grows the shadow before blurring. */
  spread: z.number().min(-200).max(200).default(0),
  color: color.default("#00000059"),
});

const base = {
  id: z.string().trim().min(1).max(40),
  /** Shown in the layer list; defaults to the layer's type. */
  name: z.string().trim().max(80).optional(),
  opacity: z.number().min(0).max(1).default(1),
  /** Degrees, clockwise, around the layer's centre. */
  rotation: z.number().min(-360).max(360).default(0),
  hidden: z.boolean().default(false),
  shadow: shadow.optional(),
};
const box = { x: pos, y: pos, w: size, h: size };
const radius = z.union([z.number().min(0).max(MAX_SIDE), z.tuple([z.number().min(0), z.number().min(0), z.number().min(0), z.number().min(0)])]);

// Single quotes: these go inside a style="…" attribute.
export const FONTS = {
  sans: "'Noto Sans', 'Helvetica Neue', Arial, sans-serif",
  serif: "'Noto Serif', Georgia, 'Times New Roman', serif",
  mono: "'Noto Sans Mono', Menlo, Consolas, monospace",
} as const;

const rectLayer = z.object({ ...base, ...box, type: z.literal("rect"), fill: fillSchema.optional(), border: border.optional(), radius: radius.default(0) });
const ellipseLayer = z.object({ ...base, ...box, type: z.literal("ellipse"), fill: fillSchema.optional(), border: border.optional() });
/** A regular polygon (3 sides = triangle) or, with `star`, a star with that many points, filling its box. */
const polygonLayer = z.object({
  ...base,
  ...box,
  type: z.literal("polygon"),
  sides: z.number().int().min(3).max(24).default(3),
  star: z.boolean().default(false),
  /** Stars: how far in the inner corners sit, 0–1 of the outer radius. */
  innerRatio: z.number().min(0.1).max(0.95).default(0.5),
  fill: fillSchema.optional(),
  border: border.optional(),
});
const lineLayer = z.object({
  ...base,
  type: z.literal("line"),
  x1: pos,
  y1: pos,
  x2: pos,
  y2: pos,
  color: color.default("#ffffff"),
  width: z.number().min(0.5).max(200).default(6),
  style: z.enum(["solid", "dashed", "dotted"]).default("solid"),
  cap: z.enum(["round", "butt", "square"]).default("round"),
  arrowStart: z.boolean().default(false),
  arrowEnd: z.boolean().default(false),
});
const textLayer = z.object({
  ...base,
  x: pos,
  y: pos,
  /** The text wraps at this width. */
  w: size,
  /** Optional: a fixed box height, with the text placed by `valign`. Omitted, the box fits the text. */
  h: size.optional(),
  type: z.literal("text"),
  text: z.string().max(5000),
  font: z.enum(["sans", "serif", "mono"]).default("sans"),
  size: z.number().min(4).max(1000).default(64),
  weight: z.number().int().min(100).max(900).default(700),
  italic: z.boolean().default(false),
  uppercase: z.boolean().default(false),
  color: color.default("#ffffff"),
  align: z.enum(["left", "center", "right"]).default("left"),
  valign: z.enum(["top", "middle", "bottom"]).default("top"),
  /** A multiple of the font size. */
  lineHeight: z.number().min(0.5).max(4).default(1.15),
  /** Pixels between letters (may be negative). */
  letterSpacing: z.number().min(-50).max(200).default(0),
  /** An outline around the letters. */
  stroke: z.object({ width: z.number().min(0).max(50), color }).optional(),
  /** A box behind the text: a pill or a caption bar. */
  background: fillSchema.optional(),
  /** Space inside the box: one value, or [top and bottom, left and right]. */
  padding: z.union([z.number().min(0).max(500), z.tuple([z.number().min(0).max(500), z.number().min(0).max(500)])]).default(0),
  radius: radius.default(0),
  border: border.optional(),
  /**
   * "box": the box fills the layer's width (and height, if set). "content": the box shrinks to fit
   * the words, up to that width, placed by `align` (and `valign` with a height): for pills and highlights.
   */
  fit: z.enum(["box", "content"]).default("box"),
});
const imageLayer = z.object({
  ...base,
  ...box,
  type: z.literal("image"),
  /** A library image (an asset id). */
  assetId: z.string().uuid(),
  fit: z.enum(["cover", "contain", "fill"]).default("cover"),
  /** With cover: which part stays in view, 0–1 across and down (0.5, 0.5 = the middle). */
  focusX: z.number().min(0).max(1).default(0.5),
  focusY: z.number().min(0).max(1).default(0.5),
  flipX: z.boolean().default(false),
  radius: radius.default(0),
  border: border.optional(),
});

export const layerSchema = z.discriminatedUnion("type", [rectLayer, ellipseLayer, polygonLayer, lineLayer, textLayer, imageLayer]);
export type Layer = z.infer<typeof layerSchema>;
export type LayerType = Layer["type"];

export const designDocSchema = z
  .object({
    width: z.number().int().min(16).max(MAX_SIDE),
    height: z.number().int().min(16).max(MAX_SIDE),
    /** Omitted: a see-through PNG. */
    background: fillSchema.optional(),
    layers: z.array(layerSchema).max(MAX_LAYERS, `A design can have up to ${MAX_LAYERS} layers`).default([]),
  })
  .superRefine((d, ctx) => {
    const seen = new Set<string>();
    d.layers.forEach((l, i) => {
      if (seen.has(l.id)) ctx.addIssue({ code: "custom", path: ["layers", i, "id"], message: `Two layers have the id “${l.id}”` });
      seen.add(l.id);
    });
  });
export type DesignDoc = z.infer<typeof designDocSchema>;

export function emptyDesign(width: number = DESIGN_SIZES.story.width, height: number = DESIGN_SIZES.story.height): DesignDoc {
  return { width, height, background: "#ffffff", layers: [] };
}

/** Every library image the design uses. */
export function designAssetIds(d: DesignDoc): string[] {
  return [...new Set(d.layers.flatMap((l) => (l.type === "image" ? [l.assetId] : [])))];
}

// ---------- Drawing (HTML and CSS, rendered by a browser) ----------

function esc(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
const n = (v: number) => Number(v.toFixed(3));
const px = (v: number) => `${n(v)}px`;

export function cssFill(f: Fill): string {
  if (typeof f === "string") return f;
  const stops = [...f.stops].sort((a, b) => a.at - b.at).map((s) => `${s.color} ${n(s.at * 100)}%`).join(", ");
  return f.type === "linear" ? `linear-gradient(${n(f.angle)}deg, ${stops})` : `radial-gradient(circle at center, ${stops})`;
}

function cssRadius(r: z.infer<typeof radius>) {
  return Array.isArray(r) ? r.map(px).join(" ") : px(r);
}

function cssBorder(b: z.infer<typeof border> | undefined) {
  return b && b.width > 0 ? `border:${px(b.width)} ${b.style} ${b.color};` : "";
}

/** Position, size, rotation, opacity and visibility shared by every boxed layer. */
function frame(l: { x: number; y: number; w: number; h?: number; rotation: number; opacity: number; hidden: boolean }) {
  return (
    [
      "position:absolute",
      `left:${px(l.x)}`,
      `top:${px(l.y)}`,
      `width:${px(l.w)}`,
      l.h !== undefined ? `height:${px(l.h)}` : "",
      l.rotation ? `transform:rotate(${n(l.rotation)}deg)` : "",
      l.opacity < 1 ? `opacity:${n(l.opacity)}` : "",
      l.hidden ? "display:none" : "",
      "box-sizing:border-box",
    ]
      .filter(Boolean)
      .join(";") + ";"
  );
}

type Shadow = z.infer<typeof shadow>;
const boxShadow = (s?: Shadow) => (s ? `box-shadow:${px(s.x)} ${px(s.y)} ${px(s.blur)} ${px(s.spread)} ${s.color};` : "");
/** For shapes drawn in SVG: follows the drawn outline, not the box. */
const dropShadow = (s?: Shadow) => (s ? `filter:drop-shadow(${px(s.x)} ${px(s.y)} ${px(s.blur / 2)} ${s.color});` : "");

/** An SVG fill: a colour, or a gradient defined under `id`. */
function svgPaint(f: Fill | undefined, id: string): { paint: string; defs: string } {
  if (!f) return { paint: "none", defs: "" };
  if (typeof f === "string") return { paint: f, defs: "" };
  const stops = [...f.stops].sort((a, b) => a.at - b.at).map((s) => `<stop offset="${n(s.at)}" stop-color="${s.color}"/>`).join("");
  if (f.type === "radial") return { paint: `url(#${id})`, defs: `<radialGradient id="${id}">${stops}</radialGradient>` };
  // CSS angles: 0deg points up, 90deg right. Turn that into a start and end point across the box.
  const rad = ((f.angle - 90) * Math.PI) / 180;
  const dx = Math.cos(rad) / 2;
  const dy = Math.sin(rad) / 2;
  return {
    paint: `url(#${id})`,
    defs: `<linearGradient id="${id}" x1="${n(0.5 - dx)}" y1="${n(0.5 - dy)}" x2="${n(0.5 + dx)}" y2="${n(0.5 + dy)}">${stops}</linearGradient>`,
  };
}

const dash = (style: "solid" | "dashed" | "dotted", w: number) =>
  style === "dashed" ? ` stroke-dasharray="${n(w * 3)} ${n(w * 2)}"` : style === "dotted" ? ` stroke-dasharray="0.01 ${n(w * 2)}"` : "";

/** The corners of a regular polygon or star filling a w × h box, starting at the top. */
export function polygonPoints(w: number, h: number, sides: number, star: boolean, innerRatio: number): [number, number][] {
  const count = star ? sides * 2 : sides;
  const pts: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / count;
    const r = star && i % 2 === 1 ? innerRatio : 1;
    pts.push([w / 2 + (Math.cos(a) * r * w) / 2, h / 2 + (Math.sin(a) * r * h) / 2]);
  }
  return pts;
}

function layerHtml(l: Layer, imageSrc: (assetId: string) => string | undefined, i: number): string {
  const attr = ` data-layer="${esc(l.id)}"`;
  switch (l.type) {
    case "rect":
      return `<div${attr} style="${frame(l)}${l.fill ? `background:${cssFill(l.fill)};` : ""}border-radius:${cssRadius(l.radius)};${cssBorder(l.border)}${boxShadow(l.shadow)}"></div>`;
    case "ellipse":
      return `<div${attr} style="${frame(l)}${l.fill ? `background:${cssFill(l.fill)};` : ""}border-radius:50%;${cssBorder(l.border)}${boxShadow(l.shadow)}"></div>`;
    case "polygon": {
      const { paint, defs } = svgPaint(l.fill, `g${i}`);
      const b = l.border && l.border.width > 0 ? l.border : null;
      const pts = polygonPoints(l.w, l.h, l.sides, l.star, l.innerRatio).map(([x, y]) => `${n(x)},${n(y)}`).join(" ");
      const stroke = b ? ` stroke="${b.color}" stroke-width="${n(b.width)}" stroke-linejoin="round" stroke-linecap="round"${dash(b.style, b.width)}` : "";
      return `<svg${attr} style="${frame(l)}overflow:visible;${dropShadow(l.shadow)}" viewBox="0 0 ${n(l.w)} ${n(l.h)}"><defs>${defs}</defs><polygon points="${pts}" fill="${paint}"${stroke}/></svg>`;
    }
    case "line": {
      // Drawn in its own SVG around the line, padded so caps, arrows and the shadow fit.
      const pad = l.width * 4 + (l.shadow ? l.shadow.blur + Math.max(Math.abs(l.shadow.x), Math.abs(l.shadow.y)) : 0);
      const left = Math.min(l.x1, l.x2) - pad;
      const top = Math.min(l.y1, l.y2) - pad;
      const w = Math.abs(l.x2 - l.x1) + pad * 2;
      const h = Math.abs(l.y2 - l.y1) + pad * 2;
      const marker = `m${i}`;
      const defs =
        l.arrowStart || l.arrowEnd
          ? `<defs><marker id="${marker}" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${l.color}"/></marker></defs>`
          : "";
      const ends = `${l.arrowStart ? ` marker-start="url(#${marker})"` : ""}${l.arrowEnd ? ` marker-end="url(#${marker})"` : ""}`;
      const style = [
        "position:absolute",
        `left:${px(left)}`,
        `top:${px(top)}`,
        `width:${px(w)}`,
        `height:${px(h)}`,
        "overflow:visible",
        l.rotation ? `transform:rotate(${n(l.rotation)}deg)` : "",
        l.opacity < 1 ? `opacity:${n(l.opacity)}` : "",
        l.hidden ? "display:none" : "",
      ]
        .filter(Boolean)
        .join(";");
      // Dots need round caps whatever the line's own cap is.
      const cap = l.style === "dotted" ? "round" : l.cap;
      return `<svg${attr} style="${style};${dropShadow(l.shadow)}" viewBox="0 0 ${n(w)} ${n(h)}">${defs}<line x1="${n(l.x1 - left)}" y1="${n(l.y1 - top)}" x2="${n(l.x2 - left)}" y2="${n(l.y2 - top)}" stroke="${l.color}" stroke-width="${n(l.width)}" stroke-linecap="${cap}"${dash(l.style, l.width)}${ends}/></svg>`;
    }
    case "text": {
      const [py, pxPad] = Array.isArray(l.padding) ? l.padding : [l.padding, l.padding];
      const boxed = Boolean(l.background || (l.border && l.border.width > 0));
      const toFlex = (a: "left" | "center" | "right" | "top" | "middle" | "bottom") =>
        a === "center" || a === "middle" ? "center" : a === "right" || a === "bottom" ? "flex-end" : "flex-start";
      // What the box looks like: its padding, background, corners, border and shadow.
      const look = [
        `padding:${px(py)} ${px(pxPad)};`,
        l.background ? `background:${cssFill(l.background)};` : "",
        `border-radius:${cssRadius(l.radius)};`,
        cssBorder(l.border),
        boxed ? boxShadow(l.shadow) : "",
        "box-sizing:border-box;",
      ].join("");
      const type = [
        `font-family:${FONTS[l.font]}`,
        `font-size:${px(l.size)}`,
        `font-weight:${l.weight}`,
        l.italic ? "font-style:italic" : "",
        l.uppercase ? "text-transform:uppercase" : "",
        `color:${l.color}`,
        `text-align:${l.align}`,
        `line-height:${n(l.lineHeight)}`,
        l.letterSpacing ? `letter-spacing:${px(l.letterSpacing)}` : "",
        l.stroke && l.stroke.width > 0 ? `-webkit-text-stroke:${px(l.stroke.width)} ${l.stroke.color};paint-order:stroke fill` : "",
        // Without a box behind it, the shadow follows the letters.
        !boxed && l.shadow ? `text-shadow:${px(l.shadow.x)} ${px(l.shadow.y)} ${px(l.shadow.blur)} ${l.shadow.color}` : "",
        "white-space:pre-wrap",
        "overflow-wrap:break-word",
      ]
        .filter(Boolean)
        .join(";");
      if (l.fit === "content") {
        // The layer's area only places the box; the box hugs the words.
        const area = `${frame(l)}display:flex;justify-content:${toFlex(l.align)};align-items:${l.h !== undefined ? toFlex(l.valign) : "flex-start"};`;
        return `<div${attr} style="${area}"><div data-box style="${look}max-width:100%;width:max-content;"><div style="${type}">${esc(l.text)}</div></div></div>`;
      }
      const outer = `${frame(l)}display:flex;flex-direction:column;justify-content:${toFlex(l.valign)};${look}`;
      return `<div${attr} style="${outer}"><div style="${type}">${esc(l.text)}</div></div>`;
    }
    case "image": {
      const src = imageSrc(l.assetId);
      const img = src
        ? `<img src="${esc(src)}" alt="" style="width:100%;height:100%;display:block;object-fit:${l.fit};object-position:${n(l.focusX * 100)}% ${n(l.focusY * 100)}%;${l.flipX ? "transform:scaleX(-1);" : ""}"/>`
        : "";
      // A missing image shows as a grey box rather than failing the whole design.
      return `<div${attr} style="${frame(l)}overflow:hidden;border-radius:${cssRadius(l.radius)};${cssBorder(l.border)}${boxShadow(l.shadow)}${src ? "" : "background:#88888844;"}">${img}</div>`;
    }
  }
}

/** The design's own styles: its canvas, scoped to #design (in a page, or in the editor's shadow root). */
export function designCss(d: DesignDoc): string {
  return `#design,#design *{margin:0;padding:0}
#design{position:relative;width:${d.width}px;height:${d.height}px;overflow:hidden;${d.background ? `background:${cssFill(d.background)};` : ""}-webkit-font-smoothing:antialiased;text-rendering:geometricPrecision}`;
}

/** The canvas and its layers. `imageSrc` turns a layer's asset id into something that can load. */
export function designBody(d: DesignDoc, imageSrc: (assetId: string) => string | undefined): string {
  return `<div id="design">\n${d.layers.map((l, i) => layerHtml(l, imageSrc, i)).join("\n")}\n</div>`;
}

/**
 * The design as one self-contained page, `width` × `height` pixels: what the worker screenshots.
 * The editor draws the same `designCss` and `designBody`, so what you see is what you export.
 */
export function designHtml(d: DesignDoc, imageSrc: (assetId: string) => string | undefined): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;width:${d.width}px;height:${d.height}px;overflow:hidden;background:transparent}
${designCss(d)}
</style></head><body>${designBody(d, imageSrc)}</body></html>`;
}

// ---------- Changes the Assistant makes (checked afterwards with designDocSchema) ----------

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A short, unused layer id: "text-1", "rect-2", … */
function freshId(type: string, used: Set<string>): string {
  const base = /^[a-z]+$/.test(type) ? type : "layer";
  for (let n = 1; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
}

/**
 * Adds layers at `index` in the stack (0 = bottom; omitted = on top), giving each an id if it has none.
 * Returns the new document unchecked: pass it through designDocSchema.
 */
export function addLayers(d: DesignDoc, raw: unknown[], index?: number): { doc: unknown; ids: string[] } {
  const used = new Set(d.layers.map((l) => l.id));
  const added = raw.map((r, i) => {
    if (!isPlainObject(r)) throw new Error(`New layer ${i + 1} must be an object with a type`);
    const id = typeof r.id === "string" && r.id.trim() ? r.id.trim() : freshId(String(r.type ?? "layer"), used);
    if (used.has(id)) throw new Error(`There is already a layer with the id “${id}”`);
    used.add(id);
    return { ...r, id };
  });
  const at = index === undefined ? d.layers.length : Math.max(0, Math.min(d.layers.length, Math.trunc(index)));
  return { doc: { ...d, layers: [...d.layers.slice(0, at), ...added, ...d.layers.slice(at)] }, ids: added.map((a) => a.id) };
}

/**
 * Changes one layer: `changes` are merged into it (an object such as a border or shadow is merged
 * too, so { border: { color } } keeps its width; null removes a setting, back to its default);
 * `moveTo` puts it at that place in the stack (0 = bottom); `remove` deletes it.
 */
export function changeLayer(d: DesignDoc, layerId: string, opts: { changes?: Record<string, unknown>; moveTo?: number; remove?: boolean }): unknown {
  const i = d.layers.findIndex((l) => l.id === layerId);
  if (i < 0) throw new Error(`No layer has the id “${layerId}” (the design has: ${d.layers.map((l) => l.id).join(", ") || "no layers"})`);
  if (opts.remove) return { ...d, layers: d.layers.filter((_, j) => j !== i) };
  const current = d.layers[i] as Record<string, unknown>;
  const next: Record<string, unknown> = { ...current };
  for (const [k, v] of Object.entries(opts.changes ?? {})) {
    if (k === "type" && v !== current.type) throw new Error("A layer's type can't change: remove it and add a new one");
    if (k === "id" || k === "type") continue;
    if (v === null) delete next[k];
    else next[k] = isPlainObject(v) && isPlainObject(current[k]) ? { ...(current[k] as Record<string, unknown>), ...v } : v;
  }
  const layers: unknown[] = d.layers.filter((_, j) => j !== i);
  const to = opts.moveTo === undefined ? i : Math.max(0, Math.min(layers.length, Math.trunc(opts.moveTo)));
  layers.splice(to, 0, next);
  return { ...d, layers };
}
