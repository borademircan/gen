import { describe, expect, it } from "vitest";
import { framedWebPage, webPageCsp, webPageTitle } from "./page";

describe("webpage helpers", () => {
  it("serves a page with no network and its own sandbox", () => {
    const csp = webPageCsp();
    expect(csp).toContain("sandbox allow-scripts");
    expect(csp).toContain("default-src 'none'");
    expect(csp).not.toMatch(/https?:/);
    expect(webPageCsp({ sandbox: false })).not.toContain("sandbox");
  });

  it("puts the policy first in <head> for srcdoc", () => {
    const out = framedWebPage("<!doctype html><html><head><title>A</title></head><body></body></html>");
    expect(out).toMatch(/<head><meta http-equiv="Content-Security-Policy" content="[^"]*default-src 'none'/);
    expect(framedWebPage("<p>hi</p>").startsWith("<meta")).toBe(true);
  });

  it("reads a clean title", () => {
    expect(webPageTitle("<title>\n  Coffee   Roastery </title>")).toBe("Coffee Roastery");
    expect(webPageTitle("<p>no title</p>")).toBe("");
  });
});
