import { describe, expect, it } from "vitest";
import { DAY, monthGrid, shiftMonth, statusOf, today } from "./calendar-shared";

describe("monthGrid", () => {
  it("starts on the Monday before the 1st and ends on the Sunday after the last day", () => {
    const weeks = monthGrid("2026-12"); // 1 Dec 2026 is a Tuesday, 31 Dec a Thursday
    expect(weeks).toHaveLength(5);
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(weeks[0][0]).toEqual({ day: "2026-11-30", inMonth: false });
    expect(weeks[0][1]).toEqual({ day: "2026-12-01", inMonth: true });
    expect(weeks[4][6]).toEqual({ day: "2027-01-03", inMonth: false });
  });

  it("needs no extra week when the month starts on a Monday", () => {
    const weeks = monthGrid("2027-02"); // 1 Feb 2027 is a Monday, 28 days
    expect(weeks).toHaveLength(4);
    expect(weeks[0][0].day).toBe("2027-02-01");
    expect(weeks[3][6].day).toBe("2027-02-28");
  });
});

describe("dates", () => {
  it("moves months across years", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
  });

  it("checks day strings and gives today as one", () => {
    expect(DAY.test("2026-12-22")).toBe(true);
    expect(DAY.test("2026-13-01")).toBe(false);
    expect(today(new Date(2026, 0, 5))).toBe("2026-01-05");
  });

  it("falls back to Idea for an unknown status", () => {
    expect(statusOf("published").label).toBe("Published");
    expect(statusOf("nope").value).toBe("idea");
  });
});

describe("episode content", () => {
  it("gives each kind of item its role", async () => {
    const { roleFor, hasCaptions } = await import("./calendar-shared");
    expect(roleFor("design")).toBe("thumbnail");
    expect(roleFor("studio")).toBe("video");
    expect(roleFor("generation", "lipsync")).toBe("video");
    expect(roleFor("generation", "image")).toBe("thumbnail");
    expect(roleFor("generation", "tts")).toBe("voice");
    expect(hasCaptions({ youtube: { title: "  " } })).toBe(false);
    expect(hasCaptions({ linkedin: { text: "Hi" } })).toBe(true);
  });
});
