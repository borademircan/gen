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
    const { roleFor, captionsDone } = await import("./calendar-shared");
    expect(roleFor("design")).toBe("thumbnail");
    expect(roleFor("studio")).toBe("video");
    expect(roleFor("generation", "lipsync")).toBe("video");
    expect(roleFor("generation", "image")).toBe("thumbnail");
    expect(roleFor("generation", "tts")).toBe("voice");
    expect(captionsDone({ platforms: ["youtube"], captions: { youtube: { title: "  " } } })).toBe(false);
    expect(captionsDone({ platforms: ["linkedin"], captions: { linkedin: { text: "Hi" } } })).toBe(true);
    expect(captionsDone({ platforms: ["linkedin", "threads"], captions: { linkedin: { text: "Hi" } } })).toBe(false);
    expect(captionsDone({ platforms: [], captions: {} })).toBe(false);
  });
});

describe("missing content", () => {
  it("lists what an unpublished episode lacks", async () => {
    const { missingParts } = await import("./calendar-shared");
    const e = { status: "script", has: { video: true, thumbnail: false }, platforms: ["linkedin"], captions: {} };
    expect(missingParts(e)).toEqual(["thumbnail", "captions"]);
    expect(missingParts({ ...e, status: "published" })).toEqual([]);
    expect(missingParts({ ...e, has: { video: true, thumbnail: true }, captions: { linkedin: { text: "Hi" } } })).toEqual([]);
  });
});

describe("first comment", () => {
  it("is offered where comments are used, within each limit, and is never required", async () => {
    const { CAPTION_PLATFORMS, captionsDone, fieldProblem, platformOf } = await import("./calendar-shared");
    const withIt = CAPTION_PLATFORMS.filter((p) => p.fields.some((f) => f.key === "firstComment")).map((p) => p.key);
    expect(withIt).toEqual(["instagram", "facebook", "tiktok", "linkedin", "youtube", "youtube_shorts"]);
    const tiktok = platformOf("tiktok")!;
    const field = tiktok.fields.find((f) => f.key === "firstComment")!;
    expect(fieldProblem(tiktok, field, "x".repeat(150))).toBeNull();
    expect(fieldProblem(tiktok, field, "x".repeat(151))).toMatch(/first comment under 150/);
    expect(captionsDone({ platforms: ["linkedin"], captions: { linkedin: { text: "Hi" } } })).toBe(true);
    expect(captionsDone({ platforms: ["linkedin"], captions: { linkedin: { firstComment: "Hi" } } })).toBe(false);
  });
});

describe("platform checks", () => {
  it("caps Instagram hashtags and checks Pinterest links", async () => {
    const { fieldProblem, hashtagCount, platformOf, tagList } = await import("./calendar-shared");
    const ig = platformOf("instagram")!;
    expect(ig.fields.map((f) => f.key)).toEqual(["caption", "firstComment"]);
    expect(tagList("#ai, agents,, #tools ")).toEqual(["ai", "agents", "tools"]);
    expect(hashtagCount("Hook line #1 not a tag? #ai\n\n#agents #KünstlicheIntelligenz a#b #2025recap")).toBe(4);
    expect(fieldProblem(ig, ig.fields[0], "Point.\n\n#a #b #c #d #e")).toBeNull();
    expect(fieldProblem(ig, ig.fields[0], "Point.\n\n#a #b #c #d #e #f")).toMatch(/at most 5 hashtags/);
    const yt = platformOf("youtube")!;
    const tags = yt.fields.find((f) => f.key === "tags")!;
    expect(fieldProblem(yt, tags, "ai agents, agentic ai")).toBeNull();
    expect(fieldProblem(yt, tags, "#ai, agents")).toMatch(/without #/);
    const pin = platformOf("pinterest")!;
    const link = pin.fields.find((f) => f.key === "link")!;
    expect(fieldProblem(pin, link, "example.com")).toMatch(/full link/);
    expect(fieldProblem(pin, link, "https://example.com/v")).toBeNull();
    const shorts = platformOf("youtube_shorts")!;
    const related = shorts.fields.find((f) => f.key === "relatedVideo")!;
    expect(fieldProblem(shorts, related, "youtube.com/watch?v=x")).toMatch(/full link/);
    expect(fieldProblem(shorts, related, "https://youtube.com/watch?v=x")).toBeNull();
    const snap = platformOf("snapchat")!;
    expect(fieldProblem(snap, snap.fields[0], "x".repeat(161))).toMatch(/160/);
  });
});
