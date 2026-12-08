import { describe, expect, it } from "vitest";
import { safeNextPath } from "./next-path";

describe("safeNextPath (where a sign-in link may send you)", () => {
  it.each([
    ["/setup?step=email", "/setup?step=email"],
    ["/setup", "/setup"],
    ["/library/abc", "/library/abc"],
    ["/%2F%2Fevil.com", "/%2F%2Fevil.com"],
  ])("keeps the path on this site: %s", (input, want) => {
    expect(safeNextPath(input)).toBe(want);
  });

  it.each([
    ["//evil.com"],
    ["/\\evil.com"],
    ["/.//evil.com"],
    ["/\t/evil.com"],
    ["/a/../..//evil.com"],
    ["https://evil.com"],
    ["javascript:alert(1)"],
    [""],
  ])("sends anything else home: %j", (input) => {
    expect(safeNextPath(input)).toBe("/");
  });

  it("ignores values that aren't text", () => {
    expect(safeNextPath(null)).toBe("/");
    expect(safeNextPath(undefined)).toBe("/");
    expect(safeNextPath(42)).toBe("/");
  });
});
