import { expect, test } from "vitest";
import { lineScale, scaleTop } from "./chart";

test("the chart's scale ends on a round, even number at or above the highest bar", () => {
  expect([0, 1, 2, 3, 9, 11, 49, 107, 2612, 6000].map(scaleTop)).toEqual([2, 2, 2, 4, 10, 20, 60, 200, 4000, 6000]);
});

test("a line's scale is whole numbers around it, never below zero", () => {
  expect(lineScale([652])).toEqual([650, 652, 654]);
  expect(lineScale([5, 5])).toEqual([3, 5, 7]);
  expect(lineScale([0, 1])).toEqual([0, 2, 4]);
  const [low, , high] = lineScale([1516, 1573]);
  expect(low).toBeLessThanOrEqual(1516);
  expect(high).toBeGreaterThanOrEqual(1573);
});
