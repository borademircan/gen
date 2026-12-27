import { describe, expect, it } from "vitest";
import { buildDoc, fitGroup, fitText, framedLayers, layerLine, parseDesignPlan, parsePageZones, shortLayer, textHeight, zoneLayers } from "./design-agents";
import { designDocSchema } from "./design-doc";

describe("design team", () => {
  it("reads the outline, with zones only on the first page", () => {
    const p = parseDesignPlan('{"name":"Sleep","look":"navy","background":"#112","pages":[{"name":"Hook","brief":"b","zones":[{"id":"Head Line","x":80,"y":-5,"w":5000,"h":300},{"id":"cta","x":80,"y":900,"w":900,"h":200}]},{"name":"Tips","zones":[{"id":"x"}]}]}', 4, 1080, 1350, 3);
    expect(p.pages).toHaveLength(2);
    expect(p.pages[0].zones.map((z) => z.id)).toEqual(["head-line", "cta"]);
    expect(p.pages[0].zones[0]).toMatchObject({ y: 0, w: 1000 });
    expect(p.pages[1].zones).toEqual([]);
    expect(() => parseDesignPlan("nope", 4, 1080, 1350, 1)).toThrow(/couldn't be read/);
  });
  it("falls back to one zone for a page", () => {
    const p = parseDesignPlan('{"name":"A","pages":[{"name":"One"}]}', 3, 1080, 1080, 1);
    expect(parsePageZones("garbage", 3, p, p.pages[0])).toMatchObject([{ id: "page", x: 0, y: 0, w: 1080, h: 1080 }]);
  });
  it("turns finished lines into layers as they stream", () => {
    const text = '{"type":"rect","x":0,"y":0,"w":10,"h":10,"fill":"#fff"}\nnot json\n{"type":"image","x":0,"y":0,"w":1,"h":1,"assetId":"x"}\n{"type":"text","x":1,"y":2,"w":300,"text":"Hi"}\n{"type":"ellipse","x":0';
    expect(zoneLayers(text, "p1-a").map((l) => l.id)).toEqual(["p1-a-1", "p1-a-2"]);
    const doc = buildDoc({ width: 100, height: 100, pages: [{ id: "page-1", name: "One", brief: "", status: "done", zones: [{ id: "a", name: "a", brief: "", x: 0, y: 0, w: 100, h: 100, agent: 1, status: "done", layers: zoneLayers(text, "p1-a", true) }] }] }, "#000");
    expect(designDocSchema.safeParse(doc).success).toBe(true);
  });
});

describe("the short layer format", () => {
  const zone = { x: 80, y: 500, w: 920, h: 600 };
  it("reads every kind of layer", () => {
    const text = [
      "rect 0 0 1080 1350 fill=lin(180,#0f1b33,#1d2a4d) r=24 border=2,#ffffff33,dashed",
      "ellipse 640 120 360 360 fill=#ffd27a op=0.9 shadow=0,0,60,#ffd27a66",
      "star 10 10 50 50 points=5 inner=0.4 fill=rad(#fff,#ffd27a)",
      "poly 0 0 40 40 fill=#000",
      "line 0 0 100 100 color=#fff width=4 style=dashed arrow=end",
      "text 80 560 size=96 weight=800 font=serif color=#f5efe6 lh=1.05 upper | Tired of\\nlying awake?",
      "text 80 1180 400 size=28 bg=#ffd27a pad=14,28 r=999 fit=content | Swipe →",
      "nonsense here",
      "text 1 2 3",
      '{"type":"text","x":100,"y":900,"text":"JSON still works"}',
      "rect 0 0 10",
    ].join("\n");
    // Reading only (done = false: no fitting to the zone); the trailing newline completes the last line.
    const layers = zoneLayers(text + "\n", "p1-a", false, zone);
    expect(layers.map((l) => l.type)).toEqual(["rect", "ellipse", "polygon", "polygon", "line", "text", "text", "text", "rect"]);
    const [bg, , star, , line, title, pill, json] = layers as unknown as Record<string, unknown>[];
    expect(bg.fill).toMatchObject({ type: "linear", angle: 180, stops: [{ color: "#0f1b33", at: 0 }, { color: "#1d2a4d", at: 1 }] });
    expect(bg.border).toMatchObject({ width: 2, style: "dashed" });
    expect(star).toMatchObject({ star: true, sides: 5, innerRatio: 0.4 });
    expect(line).toMatchObject({ arrowEnd: true, arrowStart: false, style: "dashed" });
    expect(title).toMatchObject({ text: "Tired of\nlying awake?", w: 920, size: 96, font: "serif", uppercase: true, lineHeight: 1.05 });
    expect(pill).toMatchObject({ background: "#ffd27a", padding: [14, 28], radius: 999, fit: "content" });
    expect(json).toMatchObject({ w: 900 });
  });
  it("leaves out what isn't a layer", () => {
    expect(shortLayer("hello world")).toBeNull();
    expect(shortLayer("line 0 0 5")).toBeNull();
  });
});

describe("text that fits its zone", () => {
  it("shrinks a headline that would run into the zone below", () => {
    const [l] = zoneLayers("text 80 160 920 size=96 weight=800 font=serif lh=1.05 | Three small habits, deeper sleep", "p2-h", true, { x: 80, y: 60, w: 920, h: 300 });
    expect(l.type).toBe("text");
    const t = l as Extract<typeof l, { type: "text" }>;
    expect(t.size).toBeLessThan(96);
    expect(textHeight(t)).toBeLessThanOrEqual(300 - 100 + 4);
    // Text that already fits is left alone.
    const short = { ...t, size: 40, text: "Hi" };
    expect(fitText(short, { x: 80, y: 60, w: 920, h: 300 })).toBe(short);
  });
});

describe("the shared frame", () => {
  it("is read from the outline and numbered on every page", () => {
    const p = parseDesignPlan('{"name":"A","frame":{"header":"label left, number right","footer":"brand","top":9999,"bottom":120},"pages":[{"name":"One"},{"name":"Two"}]}', 3, 1080, 1350, 2);
    expect(p.frame).toEqual({ header: "label left, number right", footer: "brand", top: 338, bottom: 120 });
    const frame = zoneLayers("rect 0 0 1080 8 fill=#ffd27a\ntext 900 60 120 size=24 align=right | {n} / {N}", "frame", true, { x: 0, y: 0, w: 1080, h: 1350 });
    const second = framedLayers(frame, 1, 5);
    expect(second.map((l) => l.id)).toEqual(["p2-frame-1", "p2-frame-2"]);
    expect((second[1] as { text: string }).text).toBe("2 / 5");
    const doc = buildDoc({ width: 1080, height: 1350, frame, pages: [{ id: "page-1", name: "One", brief: "", status: "done", zones: [] }, { id: "page-2", name: "Two", brief: "", status: "done", zones: [] }] }, "#000");
    expect(doc.pages[1].layers).toHaveLength(2);
  });
  it("reads library images in the short format", () => {
    expect(shortLayer("image 0 0 500 400 asset=0b8f6a2e-1111-4222-8333-944455556666 fit=contain focus=0.5,0.2 flip r=24")).toMatchObject({ type: "image", assetId: "0b8f6a2e-1111-4222-8333-944455556666", fit: "contain", focusX: 0.5, focusY: 0.2, flipX: true, radius: 24 });
    expect(shortLayer("image 0 0 10 10")).toBeNull();
  });
});

describe("what other agents see", () => {
  it("writes layers back as short lines that read the same", () => {
    const lines = ["rect 10 20 300 200 fill=lin(180,#111111,#222222) r=24 border=2,#ffffff op=0.5", "text 80 600 900 size=64 weight=800 font=serif color=#f5efe6 align=center upper | Hello\\nthere", "line 0 0 100 50 color=#ffffff width=4 style=dashed", "star 5 5 40 40 fill=#ffd27a"];
    const layers = zoneLayers(lines.join("\n"), "z", true);
    const again = zoneLayers(layers.map(layerLine).join("\n"), "z", true);
    expect(again).toEqual(layers);
  });
});

describe("keeping to the plan", () => {
  const zone = { x: 80, y: 400, w: 920, h: 500 };
  const draw = (t: string) => zoneLayers(t, "z", true);
  it("leaves a zone that keeps to its box alone", () => {
    const l = draw("rect 100 420 400 300 fill=#fff");
    expect(fitGroup(l, zone)).toBe(l);
  });
  it("moves a zone drawn in its box's own coordinates onto the canvas", () => {
    const [r] = fitGroup(draw("rect 20 30 400 300 fill=#fff"), zone) as { x: number; y: number }[];
    expect([r.x, r.y]).toEqual([100, 430]);
  });
  it("moves back and shrinks what runs out of the box", () => {
    const out = fitGroup(draw("rect 80 400 1200 400 fill=#fff\ntext 80 820 600 size=40 | Below"), zone) as { x: number; y: number; w: number }[];
    expect(out[0].w).toBeLessThanOrEqual(920);
    expect(out[0].x).toBeGreaterThanOrEqual(80);
    expect(out[1].y).toBeLessThan(900);
  });
  it("ignores faint decorations that spill over", () => {
    const l = draw("ellipse -200 200 900 900 fill=#fff op=0.2\nrect 100 420 400 300 fill=#fff");
    expect(fitGroup(l, zone)).toBe(l);
  });
});
