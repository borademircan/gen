import { describe, expect, it } from "vitest";
import { NOTIFICATION_KINDS, NOTIFICATION_TABS, timeAgo } from "./notifications-shared";

describe("notifications", () => {
  it("says how long ago, then the date", () => {
    const now = Date.parse("2026-12-25T12:00:00Z");
    expect(timeAgo("2026-12-25T11:59:40Z", now)).toBe("just now");
    expect(timeAgo("2026-12-25T11:55:00Z", now)).toBe("5 min ago");
    expect(timeAgo("2026-12-25T09:00:00Z", now)).toBe("3 h ago");
    expect(timeAgo("2026-12-23T12:00:00Z", now)).toBe("2 d ago");
  });
  it("has a tab for every kind, after All", () => {
    expect(NOTIFICATION_TABS.map((t) => t.key)).toEqual(["all", ...NOTIFICATION_KINDS]);
  });
});
