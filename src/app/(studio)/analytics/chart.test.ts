import { expect, test } from "vitest";
import { scaleTop } from "./chart";

test("the chart's scale ends on a round, even number at or above the highest bar", () => {
  expect([0, 1, 2, 3, 9, 11, 49, 107, 2612, 6000].map(scaleTop)).toEqual([2, 2, 2, 4, 10, 20, 60, 200, 4000, 6000]);
});
