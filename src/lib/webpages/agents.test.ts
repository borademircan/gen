import { describe, expect, it } from "vitest";
import { assemblePage, cleanSection, parsePlan, parseSectionPlan, partSystem, sectionHtml, streamedOutline } from "./agents";

const plan = (sections: unknown[]) => JSON.stringify({ title: "Torra", lang: "pt-PT", css: ":root{--bg:#fff}", sections });

describe("agents building a page", () => {
  it("reads the planner's plan from around its JSON, tidying ids and keeping parts to the team size", () => {
    const p = parsePlan(
      `Here it is:\n${plan([
        { id: "Hero Banner", name: "Hero", brief: "Big", parts: [{ id: "Copy", brief: "text" }, { id: "art", brief: "svg", wide: true }] },
        { id: "hero banner", name: "Again", parts: Array.from({ length: 9 }, (_, i) => ({ id: `card ${i}` })) },
        { id: "9-faq", name: "FAQ" },
      ])}\nDone.`,
      4,
    );
    expect(p.title).toBe("Torra");
    expect(p.sections.map((s) => s.id)).toEqual(["hero-banner", "hero-banner-2", "s-9-faq"]);
    expect(p.sections[0].parts).toEqual([{ id: "copy", brief: "text", wide: false }, { id: "art", brief: "svg", wide: true }]);
    expect(p.sections[1].parts).toHaveLength(4);
    // Planned without parts: one part, the whole width.
    expect(p.sections[2].parts).toEqual([{ id: "main", brief: "FAQ", wide: true }]);
  });

  it("refuses a plan that can't be used", () => {
    expect(() => parsePlan("no json here", 4)).toThrow(/didn't send a plan/);
    expect(() => parsePlan(plan([{ id: "only" }]), 4)).toThrow(/too few/);
  });

  it("tells each agent its part, its teammates and the section's layout", () => {
    const p = parsePlan(plan([{ id: "nav", name: "Nav" }, { id: "pricing", name: "Pricing", css: "[data-agent-section=\"pricing\"] .gen-parts{grid-template-columns:repeat(2,1fr)}", parts: [{ id: "free", brief: "Free plan" }, { id: "pro", brief: "Pro plan" }] }]), 3);
    const sys = partSystem(p, p.sections[1], p.sections[1].parts[1]);
    expect(sys).toContain('[data-agent-part="pro"]');
    expect(sys).toContain("- free: agent 1: Free plan");
    expect(sys).toContain("repeat(2,1fr)");
  });

  it("puts each section's parts in their grid cells, under the design system", () => {
    const p = parsePlan(plan([{ id: "a", name: "A", css: "x{}", parts: [{ id: "one", wide: true }, { id: "two" }] }, { id: "b", name: "B" }]), 3);
    const sections = p.sections.map((s) => ({ ...s, parts: s.parts.map((pt) => ({ ...pt, html: "```html\n<p>" + pt.id + "</p><script>x()</script>\n```" })) }));
    const html = assemblePage(p, sections);
    expect(html).toMatch(/<title>Torra<\/title>/);
    expect(html).toContain(".gen-parts{display:grid");
    // Parts may carry their own scripts (their interactions) into the finished page.
    expect(html).toContain('<div class="gen-part gen-wide" data-agent-part="one"><p>one</p><script>x()</script></div>');
    expect(html.indexOf('data-agent-section="a"')).toBeLessThan(html.indexOf('data-agent-section="b"'));
    expect(html).not.toContain("```");
    expect(html).toContain('<style data-tw></style>');
    expect(sectionHtml(sections[0])).toContain('<section data-agent-section="a" id="a">');
    expect(cleanSection("```\n<p>x</p>\n```")).toBe("<p>x</p>");
  });
});

describe("page titles", () => {
  it("reads entities in the title as the characters they stand for", async () => {
    const { webPageTitle } = await import("./page");
    expect(webPageTitle("<title>Spoke &amp; Wrench &#8212; Bikes</title>")).toBe("Spoke & Wrench — Bikes");
    expect(webPageTitle("<title>A &lt;b&gt; tag</title>")).toBe("A <b> tag");
  });
});

describe("changing a page the team built", () => {
  it("reads a built page back into its sections and parts", async () => {
    const { parseAgentPage, parseLead } = await import("./agents");
    const p = parsePlan(plan([{ id: "hero", name: "Hero", css: "[data-agent-section=\"hero\"]{padding:4rem 0}", parts: [{ id: "copy" }, { id: "art", wide: true }] }, { id: "footer", name: "Footer" }]), 3);
    const sections = p.sections.map((s) => ({ ...s, parts: s.parts.map((pt) => ({ ...pt, html: `<style>[data-agent-part="${pt.id}"] h2{color:red}</style><div class="x"><h2>${pt.id} &amp; more</h2><div>inner</div></div>` })) }));
    const back = parseAgentPage(assemblePage(p, sections))!;
    expect(back.title).toBe("Torra");
    expect(back.lang).toBe("pt-PT");
    expect(back.css).toBe(":root{--bg:#fff}");
    expect(back.sections.map((s) => s.id)).toEqual(["hero", "footer"]);
    expect(back.sections[0].parts.map((x) => [x.id, x.wide])).toEqual([["copy", false], ["art", true]]);
    expect(back.sections[0].parts[0].html).toContain("<div>inner</div></div>");
    expect(parseAgentPage("<html><body><p>one Claude</p></body></html>")).toBeNull();
    expect(parseLead('{"sections":["footer","nope"]}', back)).toEqual(["footer"]);
    expect(parseLead("garbled", back)).toEqual(["hero", "footer"]);
  });
});

describe("agents editing their part in place", () => {
  it("applies an agent's edits to its part, and leaves it as it is when unchanged or the edits don't fit", async () => {
    const { editedPart } = await import("./agents");
    const part = '<div class="card"><h3>Free</h3><p>$0 forever</p></div>';
    const edit = "<<<<<<< FIND\n<p>$0 forever</p>\n=======\n<p>$0, free forever</p>\n>>>>>>> REPLACE";
    expect(editedPart(part, edit)).toEqual({ html: '<div class="card"><h3>Free</h3><p>$0, free forever</p></div>', changed: true });
    expect(editedPart(part, "UNCHANGED")).toEqual({ html: part, changed: false });
    const miss = editedPart(part, "<<<<<<< FIND\n<p>nope</p>\n=======\n<p>x</p>\n>>>>>>> REPLACE");
    expect(miss.html).toBe(part);
    expect(miss.changed).toBe(false);
    expect(miss.error).toBeTruthy();
  });
});

describe("section planning", () => {
  const outline = { id: "pricing", name: "Pricing", brief: "Two plans", css: "", parts: [{ id: "main", brief: "Two plans", wide: true }] };
  it("reads a section's parts and layout", () => {
    const s = parseSectionPlan('{"brief":"Free and Pro","css":"[data-agent-section=\\"pricing\\"] .gen-parts{grid-template-columns:1fr 1fr}","parts":[{"id":"Free Plan","brief":"Free"},{"id":"pro","brief":"Pro","wide":false},{"id":"x"},{"id":"y"}]}', 3, outline);
    expect(s.parts.map((p) => p.id)).toEqual(["free-plan", "pro", "x"]);
    expect(s.brief).toBe("Free and Pro");
    expect(s.css).toContain("grid-template-columns");
  });
  it("falls back to the outline's single part", () => {
    expect(parseSectionPlan("nope", 3, outline)).toBe(outline);
    expect(parseSectionPlan('{"parts":[]}', 3, outline)).toBe(outline);
  });
});

describe("the outline as it streams", () => {
  it("has the look and every complete section", () => {
    const full = '{"title":"Brew \\"Lab\\"","lang":"en","css":":root{--bg:#fff} a{color:red}","sections":[{"id":"nav","name":"Nav","brief":"links {x}"},{"id":"hero","name":"Hero","brief":"big"},{"id":"menu","na';
    const o = streamedOutline(full);
    expect(o.title).toBe('Brew "Lab"');
    expect(o.css).toBe(":root{--bg:#fff} a{color:red}");
    expect(o.sections).toEqual([{ id: "nav", name: "Nav", brief: "links {x}" }, { id: "hero", name: "Hero", brief: "big" }]);
    expect(streamedOutline('{"title":"A","css":":root{').css).toBeUndefined();
  });
});
