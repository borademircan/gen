import { describe, expect, it } from "vitest";
import { emptyTimeline, laneKeyOf, soundLanes, timelineSchema, withoutTrack, type Timeline } from "./studio-timeline";

const sound = { id: "s", kind: "effect" as const, trackId: "amb", name: "Rain", assetId: "00000000-0000-4000-8000-000000000001", start: 0, inS: 0, d: 2, volume: 1, fadeIn: 0, fadeOut: 0 };
const t: Timeline = { ...emptyTimeline(), tracks: [{ id: "amb", kind: "effect", name: "Ambience" }], sounds: [sound] };

describe("sound tracks", () => {
  it("gives projects saved before tracks existed the three every project has", () => {
    const { tracks, ...old } = emptyTimeline();
    void tracks;
    expect(soundLanes(timelineSchema.parse(old)).map((l) => l.key)).toEqual(["voice", "music", "effect"]);
  });

  it("puts an added track under its kind's own, with its sounds on it", () => {
    expect(soundLanes(t).map((l) => l.name)).toEqual(["Voice-over", "Music", "Sound effects", "Ambience"]);
    expect(laneKeyOf(timelineSchema.parse(t).sounds[0], t)).toBe("track:amb");
  });

  it("keeps the sounds of a removed track", () => {
    const after = withoutTrack(t, "amb");
    expect(after.tracks).toEqual([]);
    expect(laneKeyOf(after.sounds[0], after)).toBe("effect");
  });
});
