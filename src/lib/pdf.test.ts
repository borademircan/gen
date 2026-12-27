import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { imagesToPdf } from "./pdf";

const jpeg = (w: number, h: number, color: string) => sharp({ create: { width: w, height: h, channels: 3, background: color } }).jpeg().toBuffer();

describe("imagesToPdf", () => {
  it("makes one page per image, sized from its pixels, with a valid cross-reference table", async () => {
    const pdf = imagesToPdf([
      { jpeg: await jpeg(1080, 1350, "#1d2a4d"), width: 1080, height: 1350 },
      { jpeg: await jpeg(1080, 1350, "#c9a24a"), width: 1080, height: 1350 },
    ]);
    const text = pdf.toString("latin1");
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text).toContain("/Count 2");
    expect(text.match(/\/MediaBox \[0 0 810 1012.5\]/g)).toHaveLength(2);
    // Every object the table lists starts exactly where it says.
    const xref = Number(/startxref\n(\d+)/.exec(text)![1]);
    const rows = text.slice(xref).split("\n").slice(3).filter((r) => / n $/.test(r));
    rows.forEach((r, i) => expect(text.slice(Number(r.slice(0, 10)), Number(r.slice(0, 10)) + 10)).toMatch(new RegExp(`^${i + 1} 0 obj`)));
  });

  it("refuses an empty list", () => {
    expect(() => imagesToPdf([])).toThrow();
  });
});
