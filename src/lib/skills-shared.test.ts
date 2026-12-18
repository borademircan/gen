import { describe, expect, it } from "vitest";
import { COMMAND, commandFrom, parseSlash } from "./skills-shared";

describe("parseSlash", () => {
  it("reads the command and what follows", () => {
    expect(parseSlash("/weekly-shorts make 3 of them")).toEqual({ command: "weekly-shorts", rest: "make 3 of them" });
    expect(parseSlash("  /ep2  ")).toEqual({ command: "ep2", rest: "" });
    expect(parseSlash("/script\nline two")).toEqual({ command: "script", rest: "line two" });
  });
  it("leaves other messages alone", () => {
    expect(parseSlash("make /weekly-shorts")).toBeNull();
    expect(parseSlash("/etc/passwd")).toBeNull();
    expect(parseSlash("/ hello")).toBeNull();
    expect(parseSlash("/2fast")).toBeNull();
  });
});

describe("commandFrom", () => {
  it("makes a valid command from a name", () => {
    for (const name of ["Weekly Shorts!", "  Épisode script ", "2025 recap", "!!!", "a".repeat(60)]) expect(COMMAND.test(commandFrom(name))).toBe(true);
    expect(commandFrom("Weekly Shorts!")).toBe("weekly-shorts");
    expect(commandFrom("2025 recap")).toBe("recap");
    expect(commandFrom("!!!")).toBe("skill");
  });
});
