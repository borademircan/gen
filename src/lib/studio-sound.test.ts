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

  it("is a plain volume when no scene changes it", () => {
    const plain = { ...t, scenes: t.scenes.map((s) => ({ ...s, levels: undefined })) };
    expect(laneVolumeFilter(laneLevels(plain, "music"), 2, 0.4)).toBe("volume=0.400");
  });
});

describe("decibels", () => {
  it("reads loudness against full scale", () => {
    expect(toDb(1)).toBe(0);
    expect(dbText(toDb(0.01))).toBe("−20 dB");
    expect(dbText(toDb(0))).toBe("silent");
  });
});
