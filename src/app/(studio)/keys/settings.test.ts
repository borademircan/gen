import { describe, expect, it } from "vitest";
import { SECRET_DEFS, SECRET_NAMES } from "@/lib/secrets";
import { accountState, APP_KEYS, helpParts, KEY_GROUPS, keyState, tabOf, tabOfKey } from "./settings";

describe("the settings page", () => {
  it("shows every key exactly once", () => {
    const shown = [...KEY_GROUPS.flatMap((g) => g.keys), ...Object.values(APP_KEYS)];
    expect([...shown].sort()).toEqual([...SECRET_NAMES].sort());
  });

  it("knows which tab a key is on, and falls back to the first tab", () => {
    expect(tabOfKey("FAL_KEY")).toBe("keys");
    expect(tabOfKey("LINKEDIN_APP")).toBe("accounts");
    expect(tabOf("connector")).toBe("connector");
    expect(tabOf("nope")).toBe("keys");
    expect(tabOf(undefined)).toBe("keys");
  });

  it("splits every help text without losing any of it", () => {
    for (const name of SECRET_NAMES) {
      const { optional, use, how } = helpParts(SECRET_DEFS[name].help);
      expect(`${optional ? "Optional. " : ""}${use}${how ? ` ${how}` : ""}`).toBe(SECRET_DEFS[name].help);
      expect(how, name).not.toBe("");
    }
  });
});

describe("keyState", () => {
  const at = "2026-12-01T00:00:00.000Z";
  const key = (source: "saved" | "environment" | "missing", unreadable = false) => ({ name: "FAL_KEY" as const, source, unreadable });
  const claude = (source: "saved" | "missing") => ({ name: "CLAUDE_CODE_OAUTH_TOKEN" as const, source, unreadable: false });

  it("goes by where the key is set and its last test", () => {
    expect(keyState(key("missing"), undefined).label).toBe("Not set");
    expect(keyState(key("saved"), undefined).tone).toBe("success");
    expect(keyState(key("environment"), { ok: null, message: "", at }).tone).toBe("success");
    expect(keyState(key("saved"), { ok: false, message: "", at }).tone).toBe("danger");
    expect(keyState(key("missing", true), undefined).label).toBe("Can't be read");
  });

  it("goes only by the test for Claude, which can work without a token", () => {
    expect(keyState(claude("missing"), { ok: true, message: "", at }).label).toBe("On");
    expect(keyState(claude("saved"), undefined).label).toBe("Not checked");
    expect(keyState(claude("saved"), { ok: false, message: "", at }).label).toBe("Not working");
    expect(keyState(claude("missing"), { ok: false, message: "", at }).label).toBe("Off");
  });
});

describe("accountState", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  it("warns in the last week of a sign-in, and says when it's over", () => {
    expect(accountState({ needsReconnect: false, endsAt: null }, now)).toEqual({ tone: "success", label: "Connected" });
    expect(accountState({ needsReconnect: false, endsAt: "2027-01-20T00:00:00.000Z" }, now)).toEqual({ tone: "success", label: "Connect again by 2027-01-20" });
    expect(accountState({ needsReconnect: false, endsAt: "2026-12-14T00:00:00.000Z" }, now).tone).toBe("warning");
    expect(accountState({ needsReconnect: true, endsAt: null }, now).tone).toBe("danger");
  });
});
