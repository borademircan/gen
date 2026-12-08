import { describe, expect, it } from "vitest";
import { OUTPAINT_MAX_PIXELS, OUTPAINT_SHAPES, planOutpaint, type OutpaintShape } from "./outpaint-shape";

describe("planOutpaint (Extend the image)", () => {
  it("zooms out 1.5× with the original centred", () => {
    expect(planOutpaint(1024, 1024, "zoom")).toEqual({ width: 1536, height: 1536, innerWidth: 1024, innerHeight: 1024, left: 256, top: 256 });
  });

  it("widens a square to 16:9, keeping its height", () => {
    const p = planOutpaint(1024, 1024, "16:9")!;
    expect(p.height).toBe(1024);
    expect(p.width).toBe(1824); // 1024 × 16/9 = 1820.4, rounded to a multiple of 16
    expect(p.left).toBe(400);
    expect(p.top).toBe(0);
  });

  it("makes a landscape image taller for 9:16, keeping its width", () => {
    const p = planOutpaint(800, 450, "9:16")!;
    expect(p.width).toBe(800);
    expect(p.height).toBe(1424);
    expect(p.innerWidth).toBe(800);
    expect(p.left).toBe(0);
  });

  it("has nothing to add when the image already has the shape", () => {
    expect(planOutpaint(1920, 1080, "16:9")).toBeNull();
    expect(planOutpaint(800, 800, "1:1")).toBeNull();
  });

  it("scales big images down to stay under the size limit", () => {
    const p = planOutpaint(3000, 3000, "zoom")!;
    expect(p.width * p.height).toBeLessThanOrEqual(OUTPAINT_MAX_PIXELS * 1.02);
    expect(p.innerWidth).toBeLessThan(3000);
    expect(p.innerWidth / p.width).toBeCloseTo(2 / 3, 2);
  });

  it("always fits the original inside the canvas, for every shape", () => {
    for (const [w, h] of [[512, 768], [1920, 1080], [1000, 1000], [4000, 1000]]) {
      for (const shape of Object.keys(OUTPAINT_SHAPES) as OutpaintShape[]) {
        const p = planOutpaint(w, h, shape);
        if (!p) continue;
        expect(p.width % 16).toBe(0);
        expect(p.height % 16).toBe(0);
        expect(p.left).toBeGreaterThanOrEqual(0);
        expect(p.top).toBeGreaterThanOrEqual(0);
        expect(p.left + p.innerWidth).toBeLessThanOrEqual(p.width);
        expect(p.top + p.innerHeight).toBeLessThanOrEqual(p.height);
      }
    }
  });

  it("refuses an image with no size", () => {
    expect(planOutpaint(0, 100, "zoom")).toBeNull();
  });
});
