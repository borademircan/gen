import { describe, expect, it } from "vitest";
import { compileShorthand } from "./shorthand";

describe("shorthand", () => {
  it("compiles tags, classes, attributes and text", () => {
    const { html, classes } = compileShorthand(`section#menu.grid.gap-6(class="md:grid-cols-2 p-[1.5rem]" aria-label='Menu')
  h2.font-head.text-4xl Fresh bread
  p.text-muted
    | Baked at #[strong 5 a.m.] daily.
  .card.md:p-8: a.btn(href="#order") Order
  img(src="data:x" alt="Bread")
  ul
    li One
    li Two
p.last Done`);
    expect(html).toBe(
      '<section id="menu" class="grid gap-6 md:grid-cols-2 p-[1.5rem]" aria-label="Menu"><h2 class="font-head text-4xl">Fresh bread</h2><p class="text-muted">Baked at <strong>5 a.m.</strong> daily.</p><div class="card md:p-8"><a class="btn" href="#order">Order</a></div><img src="data:x" alt="Bread"><ul><li>One</li><li>Two</li></ul></section><p class="last">Done</p>',
    );
    expect(classes).toEqual(expect.arrayContaining(["md:grid-cols-2", "p-[1.5rem]", "card", "md:p-8", "font-head"]));
  });
  it("keeps style and script blocks raw, and gives scripts their part", () => {
    const { html } = compileShorthand(`style.
  .a { color: red }
    .b {}
script.
  root.dataset.on = "1";
div ok`);
    expect(html).toContain("<style>.a { color: red }\n  .b {}</style>");
    expect(html).toMatch(/<script>\(\(\) => \{ const root = [^\n]+\nroot\.dataset\.on = "1";\n\}\)\(\);<\/script><div>ok<\/div>/);
  });
  it("handles brackets inside inline tags", () => {
    expect(compileShorthand('p\n  | See #[a(href="#classes" class="text-[var(--accent)] font-semibold") Brewing #[em Classes]].').html).toBe(
      '<p>See <a class="text-[var(--accent)] font-semibold" href="#classes">Brewing <em>Classes</em></a>.</p>',
    );
  });
  it("runs no code and closes what's open", () => {
    const { html } = compileShorthand(`- var x = 1\neach i in [1,2]\n  li= i\ndiv\n  p half`, {});
    expect(html).toBe("<div><p>half</p></div>");
    expect(compileShorthand("div\n  p one\n  p tw", { partial: true }).html).toBe("<div><p>one</p></div>");
  });
});
