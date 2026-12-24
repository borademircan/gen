import { expect, test } from "vitest";
import { followerLine, total } from "./numbers";

test("followers are worked out back from a known total, and a known total wins", () => {
  const line = followerLine([
    { day: "2026-12-19", metrics: { views: 1 } },
    { day: "2026-12-20", metrics: { newFollowers: 1, lostFollowers: 0 } },
    { day: "2026-12-22", metrics: { newFollowers: 25, lostFollowers: 1 } },
    { day: "2026-12-23", metrics: { newFollowers: 3, followers: 640 } },
    { day: "2026-12-24", metrics: { followers: 652 } },
  ]);
  expect([...line]).toEqual([["2026-12-24", 652], ["2026-12-23", 640], ["2026-12-22", 637], ["2026-12-21", 613], ["2026-12-20", 613]]);
  expect(followerLine([{ day: "2026-12-20", metrics: { newFollowers: 1 } }]).size).toBe(0);
});

test("only the latest count of views without a day is added", () => {
  const days = [
    { day: "2026-12-22", metrics: { views: 1, interactions: 2 } },
    { day: "2026-12-23", metrics: { lateViews: 9 } },
    { day: "2026-12-24", metrics: { lateViews: 16 } },
  ];
  expect(total(days, "views")).toBe(17);
  expect(total(days, "interactions")).toBe(2);
  expect(total(days, "watchMin")).toBeUndefined();
});
