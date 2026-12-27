import { afterEach, describe, expect, it, vi } from "vitest";
import { isChatViewed, setChatViewing } from "./chat-presence";

describe("chat presence", () => {
  afterEach(() => vi.useRealTimers());
  it("counts a chat as viewed for 45 s after its last beat, and not once it's left", () => {
    vi.useFakeTimers();
    setChatViewing("a", true);
    expect(isChatViewed("a")).toBe(true);
    vi.advanceTimersByTime(44_000);
    expect(isChatViewed("a")).toBe(true);
    vi.advanceTimersByTime(2_000);
    expect(isChatViewed("a")).toBe(false);
    setChatViewing("a", true);
    setChatViewing("a", false);
    expect(isChatViewed("a")).toBe(false);
    expect(isChatViewed("never")).toBe(false);
  });
});
