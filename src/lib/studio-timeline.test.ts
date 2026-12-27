import { describe, expect, it } from "vitest";
import { indexToPlaceAfter, modelRatio, sceneCuts, totalLength } from "./studio-timeline";

const scenes = (...ids: string[]) => ids.map((id) => ({ id }));

/** Adds clips one by one the way approved quotes do: each is placed after its anchor and the earlier clips for it. */
function run(start: string[], clips: { id: string; after: string }[], order: number[]) {
  const line = scenes(...start);
  for (const k of order) {
    const earlier = new Set(clips.slice(0, k).filter((c) => c.after === clips[k].after).map((c) => c.id));
    line.splice(indexToPlaceAfter(line, clips[k].after, earlier)! + 1, 0, { id: clips[k].id });
  }
  return line.map((s) => s.id).join(" ");
}

describe("indexToPlaceAfter (where an approved clip goes)", () => {
  it("keeps clips quoted for the same place in the order they were quoted, however they're approved", () => {
    const clips = [{ id: "x", after: "a" }, { id: "y", after: "a" }, { id: "z", after: "a" }];
    for (const order of [[0, 1, 2], [2, 1, 0], [1, 2, 0], [1, 0, 2]]) expect(run(["a", "b"], clips, order)).toBe("a x y z b");
  });

  it("still finds the right scene after earlier clips moved its number", () => {
    const clips = [{ id: "x", after: "a" }, { id: "y", after: "b" }, { id: "z", after: "c" }];
    for (const order of [[0, 1, 2], [2, 0, 1]]) expect(run(["a", "b", "c"], clips, order)).toBe("a x b y c z");
  });

  it("is null when the scene was removed", () => {
    expect(indexToPlaceAfter(scenes("a"), "gone", new Set())).toBeNull();
  });
});

describe("sceneCuts", () => {
  const scene = (id: string, d: number) => ({ id, type: "color" as const, name: id, d, color: "#000000" });
  it("cuts at cuts exactly, and a transition at its middle", () => {
    const t = { scenes: [scene("a", 3), scene("b", 2), scene("c", 4)], transitions: [{ name: "Cut" as const, d: 0 }, { name: "Crossfade" as const, d: 1 }] };
    const cuts = sceneCuts(t);
    expect(cuts.map((c) => c.start)).toEqual([0, 3, 4.5]);
    expect(cuts.map((c) => c.d)).toEqual([3, 1.5, 3.5]);
    expect(cuts.reduce((s, c) => s + c.d, 0)).toBeCloseTo(totalLength(t));
  });
});

describe("modelRatio", () => {
  it("keeps the project's shape when the model makes it, else takes the closest", () => {
    expect(modelRatio(["16:9", "9:16", "1:1"], "9:16")).toBe("9:16");
    expect(modelRatio(["16:9", "9:16", "1:1", "3:4"], "4:5")).toBe("3:4");
    expect(modelRatio(["16:9", "9:16", "1:1"], "4:5")).toBe("1:1");
    expect(modelRatio(null, "4:5")).toBeNull();
  });
});
