import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The worker runs with tsx, not as a Next.js server: a module marked "server-only" throws when it loads
// (it took the worker down once). Every Gen module the worker imports directly must work without it.
describe("the worker's imports", () => {
  it("none of the modules it loads is marked server-only", () => {
    const src = readFileSync(path.join(__dirname, "index.ts"), "utf8");
    const mods = [...src.matchAll(/from "@\/([^"]+)"/g)].map((m) => m[1]);
    expect(mods.length).toBeGreaterThan(3);
    const marked = mods.filter((m) => {
      const file = ["ts", "tsx"].map((x) => path.join(__dirname, "..", `${m}.${x}`)).find(existsSync);
      return file && /^import "server-only";/m.test(readFileSync(file, "utf8"));
    });
    expect(marked).toEqual([]);
  });
});
