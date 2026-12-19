import { describe, expect, it } from "vitest";
import { framedPage, pageCsp, pageTitle, withThreeImports } from "./page";

const MAP = '<script type="importmap">{"imports":{"three":"/vendor/three/three.module.js","three/addons/":"/vendor/three/addons/"}}</script>';

describe("withThreeImports", () => {
  it("puts the import map first in <head>", () => {
    expect(withThreeImports("<!doctype html><html><head><title>x</title></head><body></body></html>")).toBe(
      `<!doctype html><html><head>${MAP}<title>x</title></head><body></body></html>`,
    );
  });

  it("drops an import map Claude wrote (a CDN one would need the network)", () => {
    const html = '<html><head lang="en"><script type="importmap">{"imports":{"three":"https://cdn.example/three.js"}}</script></head></html>';
    const out = withThreeImports(html);
    expect(out).not.toContain("cdn.example");
    expect(out).toBe(`<html><head lang="en">${MAP}</head></html>`);
  });

  it("adds it after the doctype when there's no <head>", () => {
    expect(withThreeImports("<!DOCTYPE html><body></body>")).toBe(`<!DOCTYPE html>${MAP}<body></body>`);
  });
});

describe("pageTitle", () => {
  it("reads and tidies the <title>", () => {
    expect(pageTitle("<head><title>\n  Low-poly   island </title></head>")).toBe("Low-poly island");
    expect(pageTitle("<body></body>")).toBe("");
  });
});

describe("pageCsp", () => {
  it("sandboxes the page and allows only three.js from Gen", () => {
    const csp = pageCsp("https://gen.example");
    expect(csp).toContain("sandbox allow-scripts allow-pointer-lock");
    expect(csp).not.toContain("allow-same-origin");
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'unsafe-inline' https://gen.example/vendor/three/");
    expect(csp).toContain("connect-src data: blob:");
  });
});

describe("framedPage", () => {
  it("puts the policy before the import map and any script, without sandbox (the iframe has that)", () => {
    const out = framedPage("<html><head><script>x()</script></head></html>", "https://gen.example");
    const meta = out.indexOf('http-equiv="Content-Security-Policy"');
    expect(meta).toBeGreaterThan(0);
    expect(meta).toBeLessThan(out.indexOf("importmap"));
    expect(out.indexOf("importmap")).toBeLessThan(out.indexOf("x()"));
    expect(out).not.toContain("sandbox");
  });
});
