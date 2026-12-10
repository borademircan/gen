import { describe, expect, it } from "vitest";
import { parseLufs, speechGainDb } from "./loudness";

describe("speechGainDb", () => {
  it("raises quiet speech to -16 LUFS", () => expect(speechGainDb(-35.2)).toBe(19.2));
  it("leaves normal and loud speech alone", () => {
    expect(speechGainDb(-17)).toBe(0);
    expect(speechGainDb(-9)).toBe(0);
  });
  it("leaves near-silence and unmeasurable tracks alone", () => {
    expect(speechGainDb(-70)).toBe(0);
    expect(speechGainDb(Number.NaN)).toBe(0);
    expect(speechGainDb(-Infinity)).toBe(0);
  });
});

describe("parseLufs", () => {
  it("reads the summary, not the running values", () =>
    expect(parseLufs("t: 0.4 M: -30 S:-120.7 I: -30.1 LUFS LRA: 0\nSummary:\n  Integrated loudness:\n    I:         -35.2 LUFS\n    Threshold: -45.6 LUFS")).toBe(-35.2));
  it("gives NaN when there's nothing to read", () => expect(parseLufs("")).toBeNaN());
});
