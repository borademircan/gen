import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { halfTurn, seamMask } from "./panorama";

const px = async (buf: Buffer, x: number, y: number) => {
  const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return [data[i], data[i + 1], data[i + 2]];
};

describe("panorama seam helpers", () => {
  it("halfTurn moves the left half to the right, and twice is the original", async () => {
    // Left half red, right half blue.
    const red = await sharp({ create: { width: 50, height: 20, channels: 3, background: "#f00" } }).png().toBuffer();
    const img = await sharp({ create: { width: 100, height: 20, channels: 3, background: "#00f" } }).composite([{ input: red, left: 0, top: 0 }]).png().toBuffer();
    const once = await halfTurn(img);
    expect(await px(once.data, 10, 5)).toEqual([0, 0, 255]);
    expect(await px(once.data, 90, 5)).toEqual([255, 0, 0]);
    const twice = await halfTurn(once.data);
    expect(await px(twice.data, 10, 5)).toEqual([255, 0, 0]);
    expect(await px(twice.data, 90, 5)).toEqual([0, 0, 255]);
  });

  it("seamMask is white only in a strip down the middle", async () => {
    const m = await seamMask(1536, 768);
    expect(await px(m, 768, 400)).toEqual([255, 255, 255]);
    expect(await px(m, 10, 400)).toEqual([0, 0, 0]);
    expect(await px(m, 1525, 400)).toEqual([0, 0, 0]);
  });
});
