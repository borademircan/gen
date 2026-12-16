import { describe, expect, it } from "vitest";
import { emptyTimeline, timelineAssetIds, withProjectItems, type Scene, type Sound, type Timeline } from "./studio-timeline";

// The Studio editor marks a scene "Missing" when its clip isn't in the library list the page gives it.
// That list is newest-first and cut at 120, so a project's older clips (Animation (Claude) scenes made
// before many newer items) used to drop out. The page now adds the project's own items to it.

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const item = (n: number, label = "x") => ({ id: id(n), type: "video" as const, url: `/media/generations/${n}/0.mp4`, label, durationS: 8, width: 1080, height: 1920 });

// 120 newer library items: the most the editor's recent list holds.
const recent = Array.from({ length: 120 }, (_, i) => item(1000 + i));
const ANIMATION = item(1, "Animation (Claude)"); // older than all of them
const LIPSYNC = item(1005, "HeyGen Avatar 6 Turbo"); // among the recent ones

const scene = (sid: string, assetId: string, inS: number) => ({ id: sid, name: sid, type: "video", assetId, inS, d: 5 }) as Scene;
const project: Timeline = {
  ...emptyTimeline(),
  ratio: "9:16",
  scenes: [scene("s1", LIPSYNC.id, 0), scene("s2", ANIMATION.id, 0), scene("s3", ANIMATION.id, 6)],
  sounds: [{ id: "v1", kind: "voice", name: "Voice", assetId: id(2), start: 0, inS: 0, d: 10, volume: 1, fadeIn: 0, fadeOut: 0 } satisfies Sound],
};

/** The scenes the editor would label "Missing": the same lookup by id as its timeline tiles. */
const missing = (media: { id: string }[]) => {
  const byId = new Map(media.map((m) => [m.id, m]));
  return project.scenes.filter((s) => (s.type === "video" || s.type === "image") && !byId.has(s.assetId)).map((s) => s.id);
};

describe("Studio project media", () => {
  it("lists every clip and sound a project uses, once each", () => {
    expect(timelineAssetIds(project)).toEqual({ media: [LIPSYNC.id, ANIMATION.id], audio: [id(2)] });
  });

  it("shows the bug without the project's own items: the older Animation scenes are Missing", () => {
    expect(missing(recent)).toEqual(["s2", "s3"]);
  });

  it("loads a project with Animation (Claude) scenes with no Missing tiles", () => {
    const used = [LIPSYNC, ANIMATION]; // what studioMediaByIds returns for timelineAssetIds(project).media
    const media = withProjectItems(recent, used);
    expect(missing(media)).toEqual([]);
    expect(media).toHaveLength(121); // the lipsync clip isn't added twice
    expect(media.slice(0, 120)).toEqual(recent); // the picker's newest-first order stays
  });
});
