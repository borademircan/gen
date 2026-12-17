import { describe, expect, it } from "vitest";
import { addLayers, changeLayer, cssFill, designAssetIds, designDocSchema, designHtml, polygonPoints } from "./design-doc";

const ASSET = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("designDocSchema", () => {
  it("fills in defaults for every layer type", () => {
    const d = designDocSchema.parse({
      width: 1080,
      height: 1920,
      layers: [
        { id: "a", type: "rect", x: 0, y: 0, w: 10, h: 10 },
        { id: "b", type: "ellipse", x: 0, y: 0, w: 10, h: 10 },
        { id: "c", type: "polygon", x: 0, y: 0, w: 10, h: 10 },
        { id: "d", type: "line", x1: 0, y1: 0, x2: 10, y2: 10 },
        { id: "e", type: "text", x: 0, y: 0, w: 100, text: "Hi" },
        { id: "f", type: "image", x: 0, y: 0, w: 10, h: 10, assetId: ASSET },
      ],
    });
    expect(d.layers.map((l) => l.opacity)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(d.layers[2]).toMatchObject({ sides: 3, star: false });
    expect(d.layers[4]).toMatchObject({ font: "sans", size: 64, weight: 700, color: "#ffffff" });
    expect(d.layers[5]).toMatchObject({ fit: "cover", focusX: 0.5 });
  });

  it("refuses colours that are not hex", () => {
    const r = designDocSchema.safeParse({ width: 100, height: 100, background: "red;}</style><script>", layers: [] });
    expect(r.success).toBe(false);
  });

  it("refuses two layers with the same id", () => {
    const r = designDocSchema.safeParse({
      width: 100,
      height: 100,
      layers: [
        { id: "x", type: "rect", x: 0, y: 0, w: 1, h: 1 },
        { id: "x", type: "rect", x: 0, y: 0, w: 1, h: 1 },
      ],
    });
    expect(r.success).toBe(false);
  });

  it("refuses unknown layer types and fonts", () => {
    expect(designDocSchema.safeParse({ width: 100, height: 100, layers: [{ id: "x", type: "video", x: 0, y: 0, w: 1, h: 1 }] }).success).toBe(false);
    expect(designDocSchema.safeParse({ width: 100, height: 100, layers: [{ id: "x", type: "text", x: 0, y: 0, w: 1, text: "a", font: "Comic Sans" }] }).success).toBe(false);
  });
});

describe("designHtml", () => {
  it("escapes text so it can't become markup", () => {
    const d = designDocSchema.parse({ width: 100, height: 100, layers: [{ id: "t", type: "text", x: 0, y: 0, w: 100, text: '<img src=x onerror="alert(1)">' }] });
    const html = designHtml(d, () => undefined);
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  });

  it("keeps every text style inside its style attribute", () => {
    for (const font of ["sans", "serif", "mono"] as const) {
      const d = designDocSchema.parse({ width: 100, height: 100, layers: [{ id: "t", type: "text", x: 0, y: 0, w: 100, text: "a", font, size: 72, color: "#123456" }] });
      expect(designHtml(d, () => undefined)).toMatch(/style="[^"]*font-family:[^"]*font-size:72px[^"]*color:#123456[^"]*"/);
    }
  });

  it("lets a text box hug its words with fit: content", () => {
    const base = { id: "t", type: "text", x: 0, y: 0, w: 600, text: "Enough", background: "#c9a24a", align: "center" };
    const hug = designHtml(designDocSchema.parse({ width: 100, height: 100, layers: [{ ...base, fit: "content" }] }), () => undefined);
    expect(hug).toContain("width:max-content");
    expect(hug).toContain("justify-content:center");
    const full = designHtml(designDocSchema.parse({ width: 100, height: 100, layers: [base] }), () => undefined);
    expect(full).not.toContain("width:max-content");
  });

  it("draws an image from the source it is given, and a grey box without one", () => {
    const d = designDocSchema.parse({ width: 100, height: 100, layers: [{ id: "i", type: "image", x: 0, y: 0, w: 50, h: 50, assetId: ASSET }] });
    expect(designHtml(d, () => "data:image/png;base64,AAAA")).toContain('src="data:image/png;base64,AAAA"');
    expect(designHtml(d, () => undefined)).toContain("background:#88888844");
    expect(designAssetIds(d)).toEqual([ASSET]);
  });

  it("puts the shadow on the letters without a box and on the box with one", () => {
    const shadow = { x: 0, y: 4, blur: 10, color: "#000000" };
    const plain = designDocSchema.parse({ width: 100, height: 100, layers: [{ id: "t", type: "text", x: 0, y: 0, w: 100, text: "a", shadow }] });
    const boxed = designDocSchema.parse({ width: 100, height: 100, layers: [{ id: "t", type: "text", x: 0, y: 0, w: 100, text: "a", shadow, background: "#1d2a4d" }] });
    expect(designHtml(plain, () => undefined)).toContain("text-shadow:0px 4px 10px #000000");
    expect(designHtml(boxed, () => undefined)).toContain("box-shadow:0px 4px 10px 0px #000000");
  });

  it("leaves the page see-through without a background", () => {
    const d = designDocSchema.parse({ width: 100, height: 100, layers: [] });
    expect(designHtml(d, () => undefined)).not.toMatch(/#design\{[^}]*background/);
  });
});

describe("shapes and fills", () => {
  it("places a triangle's first corner at the top middle", () => {
    const [top, right, left] = polygonPoints(100, 100, 3, false, 0.5);
    expect(top).toEqual([50, 0]);
    expect(right[0]).toBeGreaterThan(50);
    expect(left[0]).toBeLessThan(50);
  });

  it("gives a five-point star ten corners, the inner ones closer in", () => {
    const pts = polygonPoints(100, 100, 5, true, 0.4);
    expect(pts).toHaveLength(10);
    const dist = ([x, y]: [number, number]) => Math.hypot(x - 50, y - 50);
    expect(dist(pts[1])).toBeCloseTo(20);
    expect(dist(pts[0])).toBeCloseTo(50);
  });

  it("writes gradients as CSS with the stops in order", () => {
    expect(cssFill({ type: "linear", angle: 90, stops: [{ color: "#ffffff", at: 1 }, { color: "#000000", at: 0 }] })).toBe("linear-gradient(90deg, #000000 0%, #ffffff 100%)");
    expect(cssFill("#123456")).toBe("#123456");
  });
});

describe("changes the Assistant makes", () => {
  const start = designDocSchema.parse({
    width: 1080,
    height: 1920,
    background: "#ffffff",
    layers: [
      { id: "bg", type: "rect", x: 0, y: 0, w: 1080, h: 1920, fill: "#1d2a4d" },
      { id: "title", type: "text", x: 80, y: 200, w: 920, text: "ONE AGENT", border: { width: 4, color: "#ffffff" } },
    ],
  });

  it("adds layers on top with fresh ids, or at a place in the stack", () => {
    const { doc, ids } = addLayers(start, [{ type: "text", x: 0, y: 0, w: 100, text: "a" }, { type: "ellipse", x: 0, y: 0, w: 10, h: 10 }]);
    expect(ids).toEqual(["text-1", "ellipse-1"]);
    expect(designDocSchema.parse(doc).layers.map((l) => l.id)).toEqual(["bg", "title", "text-1", "ellipse-1"]);
    const under = addLayers(start, [{ id: "glow", type: "ellipse", x: 0, y: 0, w: 10, h: 10 }], 1);
    expect(designDocSchema.parse(under.doc).layers.map((l) => l.id)).toEqual(["bg", "glow", "title"]);
  });

  it("refuses an id that's taken", () => {
    expect(() => addLayers(start, [{ id: "title", type: "rect", x: 0, y: 0, w: 1, h: 1 }])).toThrow(/already a layer/);
  });

  it("merges changes, keeping the rest of a border, and null removes a setting", () => {
    const doc = designDocSchema.parse(changeLayer(start, "title", { changes: { text: "TWO AGENTS", size: 120, border: { color: "#5ff2ff" } } }));
    const t = doc.layers[1];
    expect(t.type === "text" && [t.text, t.size, t.border]).toEqual(["TWO AGENTS", 120, { width: 4, color: "#5ff2ff", style: "solid" }]);
    const plain = designDocSchema.parse(changeLayer(start, "title", { changes: { border: null } }));
    expect(plain.layers[1].type === "text" && plain.layers[1].border).toBeUndefined();
  });

  it("moves and removes layers, and names the ids when one is missing", () => {
    expect(designDocSchema.parse(changeLayer(start, "title", { moveTo: 0 })).layers.map((l) => l.id)).toEqual(["title", "bg"]);
    expect(designDocSchema.parse(changeLayer(start, "bg", { remove: true })).layers.map((l) => l.id)).toEqual(["title"]);
    expect(() => changeLayer(start, "nope", { remove: true })).toThrow(/bg, title/);
    expect(() => changeLayer(start, "bg", { changes: { type: "ellipse" } })).toThrow(/type can't change/);
  });

  it("leaves a bad change for the schema to catch", () => {
    expect(designDocSchema.safeParse(changeLayer(start, "title", { changes: { color: "red" } })).success).toBe(false);
  });
});
