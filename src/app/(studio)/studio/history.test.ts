import { describe, expect, it } from "vitest";
import { emptyTimeline, type Timeline } from "@/lib/studio-timeline";
import { recordChange, startHistory, stepBack, stepForward } from "./history";

const at = (d: number, ...more: string[]): Timeline => ({
  ...emptyTimeline(),
  scenes: ["a", ...more].map((id) => ({ id, name: id, type: "color" as const, color: "#000000", d })),
});

describe("undo and redo", () => {
  it("takes a whole drag back in one step, however long it lasted", () => {
    let h = startHistory(at(1));
    for (const [k, d] of [2, 3, 4].entries()) h = recordChange(h, at(d), { press: 1, held: true, at: k * 5000 });
    expect(h.past).toHaveLength(1);
    expect(stepBack(h).now).toEqual(at(1));
    expect(stepForward(stepBack(h)).now).toEqual(at(4));
  });

  it("keeps separate clicks, and pauses in typing, as separate steps", () => {
    let h = recordChange(startHistory(at(1)), at(2), { press: 1, held: false, at: 0 });
    h = recordChange(h, at(3), { press: 2, held: false, at: 100 });
    h = recordChange(h, at(4), { press: 2, held: false, at: 300 });
    h = recordChange(h, at(5), { press: 2, held: false, at: 2000 });
    expect(h.past).toEqual([at(1), at(2), at(4)]);
  });

  it("never joins adding or removing something to the change before it", () => {
    let h = recordChange(startHistory(at(1)), at(2), { press: 1, held: false, at: 0 });
    h = recordChange(h, at(2, "b"), { press: 1, held: false, at: 50 });
    expect(stepBack(h).now).toEqual(at(2));
  });

  it("drops what was undone once something new is changed, and stops at either end", () => {
    const h = stepBack(recordChange(startHistory(at(1)), at(2), { press: 1, held: false, at: 0 }));
    expect(stepBack(h)).toBe(h);
    const changed = recordChange(h, at(9), { press: 2, held: false, at: 10 });
    expect(stepForward(changed)).toBe(changed);
  });
});
