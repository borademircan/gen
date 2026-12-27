import { describe, expect, it } from "vitest";
import { dbText, laneLevelAt, laneLevels, laneVolumeFilter, toDb } from "./studio-sound";
import { timelineSchema } from "./studio-timeline";

const t = timelineSchema.parse({
  ratio: "16:9",
  resolution: "720p",
  scenes: [
    { id: "a", name: "A", type: "color", color: "#000000", d: 4, levels: { music: 1.5 } },
    { id: "b", name: "B", type: "color", color: "#000000", d: 4, levels: { music: 0.5, voice: 0 } },
    { id: "c", name: "C", type: "color", color: "#000000", d: 4 },
  ],
  transitions: [{ name: "Cut", d: 0 }, { name: "Crossfade", d: 1 }],
});

describe("lane levels per scene", () => {
  it("uses each scene's level, easing across a cut and gliding over a transition", () => {
    const music = laneLevels(t, "music");
    expect(laneLevelAt(music, 1)).toBeCloseTo(1.5);
    expect(laneLevelAt(music, 4)).toBeCloseTo(1);
    expect(laneLevelAt(music, 5)).toBeCloseTo(0.5);
    expect(laneLevelAt(music, 7.5)).toBeCloseTo(0.75); // halfway through the 1 s crossfade that starts at 7 s
    expect(laneLevelAt(music, 9)).toBeCloseTo(1);
  });

  it("keeps the lanes apart", () => {
    const voice = laneLevels(t, "voice");
    expect([1, 5, 9].map((s) => laneLevelAt(voice, s))).toEqual([1, 0, 1]);
  });

  it("leaves sound effects at their own volume", () => {
    expect(laneVolumeFilter(laneLevels(t, "effect"), 0, 0.8)).toBe("volume=0.800");
  });

  it("is a plain volume when no scene changes it", () => {
    const plain = { ...t, scenes: t.scenes.map((s) => ({ ...s, levels: undefined })) };
    expect(laneVolumeFilter(laneLevels(plain, "music"), 2, 0.4)).toBe("volume=0.400");
  });
});

describe("older projects' whole-video levels", () => {
  const old = { ...t, mix: { video: 2, voice: 2, music: 0.05 }, scenes: [{ id: "v", name: "V", type: "video", assetId: "00000000-0000-4000-8000-000000000001", inS: 0, d: 4, volume: 1.2 }, t.scenes[1], t.scenes[2]] };

  it("moves them into the scenes, once", () => {
    const now = timelineSchema.parse(old);
    expect(now).not.toHaveProperty("mix");
    expect(now.scenes[0]).toMatchObject({ volume: 2.4, levels: { voice: 2, music: 0.05 } });
    expect(now.scenes[1].levels).toEqual({ voice: 0, music: 0.025 });
    expect(timelineSchema.parse(now)).toEqual(now);
  });

  it("leaves scenes alone when nothing was changed", () => {
    expect(timelineSchema.parse({ ...t, mix: { video: 1, voice: 1, music: 1 } })).toEqual(t);
  });
});

describe("decibels", () => {
  it("reads loudness against full scale", () => {
    expect(toDb(1)).toBe(0);
    expect(dbText(toDb(0.01))).toBe("−20 dB");
    expect(dbText(toDb(0))).toBe("silent");
  });
});

describe("renderGainDb", () => {
  it("brings a finished video to -14 LUFS, up or down, and leaves near or silent ones alone", async () => {
    const { renderGainDb } = await import("./loudness");
    expect(renderGainDb(-36)).toBe(22);
    expect(renderGainDb(-9)).toBe(-5);
    expect(renderGainDb(-14.3)).toBe(0);
    expect(renderGainDb(-50)).toBe(30);
    expect(renderGainDb(-70)).toBe(0);
    expect(renderGainDb(Number.NaN)).toBe(0);
  });
});
