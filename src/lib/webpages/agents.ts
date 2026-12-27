import { applyEdits, EDIT_FORMAT } from "@/lib/animation/source";

// Pages built by a team of agents (lib/webpages/pages.ts buildWebPageWithAgents). A planner agent
// writes the shared design system and plans the page as sections, each split into parts for the
// team (a heading, each feature card, each pricing plan…) with how the parts sit together. Then the
// whole team works on one section at a time: every agent writes one part of it at once, and when the
// section is done they all move on to the next. Agent 1 always takes the first part, agent 2 the
// second and so on, so the same cursors travel down the page together. While they work, the live
// state below is what the page's builder view draws. Pure helpers and in-memory state.

export type PartPlan = { id: string; brief: string; wide: boolean };
export type SectionPlan = { id: string; name: string; brief: string; css: string; parts: PartPlan[] };
export type PagePlan = { title: string; lang: string; css: string; sections: SectionPlan[] };

export type BuildPhase = "planning" | "building" | "reviewing" | "done" | "failed";
export type WorkStatus = "waiting" | "writing" | "done" | "failed";
export type BuildPart = PartPlan & { agent: number; status: WorkStatus; /** What it compiles to (see src). */ html: string; /** What its agent wrote, in shorthand (lib/webpages/shorthand), on a first write. */ src?: string; error?: string };
export type BuildSection = Omit<SectionPlan, "parts"> & { status: WorkStatus; parts: BuildPart[]; /** The planner is splitting it into parts now. */ planning?: boolean; /** The section as written so far (filled in when read). */ html: string };
/** A note the person pinned to part of the page while the agents work; the agent of that part takes it in. */
export type BuildComment = { id: string; n: number; section: string; part: string; path: string; excerpt: string; text: string; status: "queued" | "applying" | "done" | "failed" };
export type AgentBuild = {
  phase: BuildPhase;
  title: string;
  css: string;
  sections: BuildSection[];
  agents: number;
  startedAt: number;
  error?: string;
  comments: BuildComment[];
  /** While planning: what the planner agent has written of its plan so far (drawn as a wireframe). */
  planText?: string;
  /** While planning: the planner's thinking so far, before it writes the plan (when shared). */
  planThinking?: string;
  /** What the team was asked for: the brief, or the change. */
  brief?: string;
  /** For the live view: the CSS for the Tailwind classes written so far. */
  twCss?: string;
};

/** The fewest and most agents in a team (they write a section's parts at the same time). */
export const MIN_AGENTS = 3;
export const MAX_AGENTS = 10;
/** The most sections a page is planned in. */
export const MAX_SECTIONS = 9;

// The builds going on now, by page id; kept a few minutes after they end so the view sees "done".
const g = globalThis as typeof globalThis & { __agentBuilds?: Map<string, AgentBuild> };
const builds = (g.__agentBuilds ??= new Map<string, AgentBuild>());

export const getBuild = (pageId: string): AgentBuild | null => builds.get(pageId) ?? null;
export function setBuild(pageId: string, b: AgentBuild) {
  builds.set(pageId, b);
  if (b.phase === "done" || b.phase === "failed") setTimeout(() => builds.get(pageId) === b && builds.delete(pageId), 10 * 60_000).unref?.();
}

/** The build as the view reads it: every section with its HTML so far. */
export const buildView = (b: AgentBuild): AgentBuild => ({ ...b, sections: b.sections.map((s) => ({ ...s, html: sectionHtml(s) })) });

/**
 * The planner's first, quick step: the page's look and its outline (which sections, in what order).
 * Each section's parts and layout come later, from sectionPlannerSystem, while the team builds the
 * section before it, so the team can start as soon as the outline is there.
 */
export function plannerSystem(agents: number): string {
  return [
    `You are the lead agent of a team of ${agents} agents that builds a single-page website together. Right now you only outline it, quickly: the look and the sections. You'll split each section into parts for the team later, while they build.`,
    'Reply with ONLY a JSON object, no explanation and no code fences: {"title": "...", "lang": "en", "css": "...", "sections": [{"id": "hero", "name": "Hero", "brief": "..."}]}',
    "- title: the site's name or the page's title. lang: the language the page is written in (the person's language unless they ask for another).",
    "- css: the look, short: a :root rule setting --bg, --surface, --fg, --muted, --accent, --accent-fg, --border, --radius, --shadow, --font-sans, --font-display (system font stacks only) and --max; then at most a few rules that make it distinctive (headings, a background, buttons). A reset, typography, .container, .btn, .btn-primary and .card already exist and use those properties.",
    `- sections: 3 to ${MAX_SECTIONS} sections in page order (a header with navigation first, a footer last). id: lower-case letters and dashes, unique; it's also the anchor the navigation links to (#id). brief: one or two sentences on what it shows (specific content direction, real copy, numbers, names).`,
    "Be quick and decisive: the team is waiting for this outline.",
  ].join("\n");
}

/** The shared base every planned page starts from, styled by the planner's custom properties. */
export const BASE_CSS = `*,*::before,*::after{box-sizing:border-box;border:0 solid var(--border,currentColor)}html{-webkit-text-size-adjust:100%}body{margin:0;background:var(--bg,#fff);color:var(--fg,#111);font:16px/1.6 var(--font-sans,system-ui,sans-serif)}
img,svg{max-width:100%;display:block}h1,h2,h3,h4{font-family:var(--font-display,var(--font-sans,inherit));line-height:1.15;margin:0 0 .5em}h1{font-size:clamp(2.2rem,5vw,3.8rem)}h2{font-size:clamp(1.7rem,3.4vw,2.6rem)}h3{font-size:1.3rem}h4{font-size:1.05rem}
p{margin:0 0 1em}a{color:var(--accent,#2563eb)}small{color:var(--muted,#666)}section{padding:clamp(56px,8vw,104px) 0}
.container{max-width:var(--max,1120px);margin:0 auto;padding:0 24px}.btn{display:inline-flex;align-items:center;gap:8px;padding:12px 22px;border-radius:var(--radius,10px);border:1px solid var(--border,#ddd);background:var(--surface,#fff);color:var(--fg,#111);font-weight:600;text-decoration:none;cursor:pointer}
.btn-primary{background:var(--accent,#2563eb);color:var(--accent-fg,#fff);border-color:transparent}.card{background:var(--surface,#fff);border:1px solid var(--border,#e5e5e5);border-radius:var(--radius,12px);box-shadow:var(--shadow,none);padding:24px}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}`;

/** Planning one section's parts while the team builds the one before it. */
export function sectionPlannerSystem(plan: PagePlan, agents: number): string {
  const page = plan.sections.map((x, i) => `${i + 1}. ${x.id} (${x.name}): ${x.brief}`).join("\n");
  return [
    `You are the lead agent of a team of ${agents} agents building a single-page website, one section at a time: every agent writes one part of a section at the same moment. You outlined the page; now you split one section into parts, while the team is building the section before it.`,
    `The page: ${plan.title} (written in ${plan.lang}). Its sections:\n${page}`,
    `The design system already on the page:\n${plan.css}`,
    'Reply with ONLY a JSON object, no explanation and no code fences: {"brief": "...", "css": "...", "parts": [{"id": "copy", "brief": "...", "wide": false}]}',
    "- brief: the section's direction in two or three sentences (what it's for, the key facts and copy), plus the look its parts share, as Tailwind classes (e.g. cards: rounded-brand bg-surface p-8 shadow-brand; headings: font-head text-3xl), so sibling parts match.",
    `- parts: 1 to ${agents} parts, one per agent, in reading order. Split along the section's natural pieces: a heading block, each card, a text column and an illustration column, footer columns. id: short, lower-case letters and dashes, unique in the section. brief: ONE short line: the part's role (e.g. "the Pro plan card", "the illustration"); its agent decides the details and writes all of its own code. wide: true for a part that spans the whole row (a heading above cards).`,
    '- css: one short rule: [data-agent-section="ID"] .gen-parts { grid-template-columns: …; } (e.g. repeat(3, 1fr) for three cards, 1.1fr .9fr for copy beside a picture), and if the section needs it, its background on [data-agent-section="ID"]. Wide parts already span every column; on phones the grid becomes one column by itself.',
    "Be brief and quick: the team starts on this section as soon as the one before it is done.",
  ].join("\n\n");
}

export const sectionPlanPrompt = (s: Pick<SectionPlan, "id" | "name" | "brief">) => `Plan this section now: ${s.id} (${s.name}). ${s.brief}`;

/** A section's parts and layout in the planner's reply; the outline's single full-width part when it can't be read. */
export function parseSectionPlan(text: string, agents: number, s: SectionPlan): SectionPlan {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  let o: Record<string, unknown> = {};
  try {
    if (start >= 0 && end > start) o = (JSON.parse(text.slice(start, end + 1)) ?? {}) as Record<string, unknown>;
  } catch {
    o = {};
  }
  const parts = planParts(o.parts, agents);
  if (!parts.length) return s;
  const brief = String(o.brief ?? "").trim().slice(0, 1200) || s.brief;
  return { ...s, brief, css: String(o.css ?? "").slice(0, 8000), parts };
}

function planParts(list: unknown, agents: number): PartPlan[] {
  const team = Math.max(MIN_AGENTS, Math.min(MAX_AGENTS, agents));
  const ids = new Set<string>();
  return (Array.isArray(list) ? list : []).slice(0, team).map((y, j) => {
    const p = (y ?? {}) as Record<string, unknown>;
    let pid = slug(p.id, `part-${j + 1}`);
    while (ids.has(pid)) pid = `${pid}-${j + 1}`;
    ids.add(pid);
    return { id: pid, brief: String(p.brief ?? "").slice(0, 800), wide: p.wide === true };
  });
}

/** How the team's agents write their parts (lib/webpages/shorthand + Tailwind). */
export const SHORTHAND_RULES = `Write your part in Pug syntax (indentation, no closing tags) styled with Tailwind CSS classes. Only plain Pug markup: no code (no "-", "=", each, if, mixins, includes or #{…}).
- tag#id.class.class(attr="value") Text after the tag. A line starting with # or . is a div. Classes with ":" "/" or "[…]" may go in .shorthand or in class="…".
- Text on its own line starts with "| ". Inline tags inside text: #[strong bold] #[a(href="#x") link].
- "ul: li Text" nests on one line. "tag." puts the indented lines below it as raw text (for style, script, pre).
- SVG works the same way: svg(viewBox="0 0 24 24" class="size-6"): path(d="…" fill="currentColor")
- Tailwind v4 utilities and responsive prefixes (sm: md: lg:), hover:, focus:, motion-safe:. The page's colours are bg-bg, bg-surface, text-fg, text-muted, bg-accent, text-accent, text-accent-fg, border-line (with /opacity, e.g. bg-accent/15); fonts font-head and font-body; rounded-brand; shadow-brand. Also .container, .btn, .btn-primary and .card.
- Only if Tailwind can't do something: a style. block whose selectors all start with [data-agent-part="ID"].
- A script. block runs on the finished page (not while building), with \`root\` set to your part's element; use it for real interactions (tabs, toggles, counters, a form's submit). Keep it short and select elements inside root only.
Example:
.flex.flex-col.gap-4
  span.text-sm.font-semibold.uppercase.tracking-widest.text-accent Pricing
  h2.font-head.text-4xl.text-fg(class="md:text-5xl") Simple plans
  p.text-muted.max-w-prose
    | Start free, upgrade when you're ready. #[strong No card needed.]
  a.btn.btn-primary(href="#signup") Get started`;

export function partSystem(plan: PagePlan, s: SectionPlan, p: PartPlan): string {
  const page = plan.sections.map((x, i) => `${i + 1}. ${x.id}: ${x.name}`).join("\n");
  const team = s.parts.map((x, i) => `- ${x.id}${x.wide ? " (full width)" : ""}: agent ${i + 1}: ${x.brief}`).join("\n");
  return [
    "You are one agent in a team building a single-page website. The whole team is writing one section right now, each agent one part of it at the same time; you write only your part, and you decide its details: the copy, the layout inside it, the styling and any interaction.",
    `The page: ${plan.title} (written in ${plan.lang}). Its sections: \n${page}`,
    `The page's design system (custom properties and base styles), already on the page:\n${plan.css}`,
    `The section being built: ${s.id} (${s.name}). ${s.brief}\nIts layout, already on the page:\n${s.css}\nIts parts, in order:\n${team}`,
    `Your part: ${p.id}. ${p.brief}`,
    SHORTHAND_RULES.replace("[data-agent-part=\"ID\"]", `[data-agent-part="${p.id}"]`),
    "Reply with ONLY your part, no explanation and no code fences. It goes inside its own grid cell for you: don't wrap it in a section or a .container. No network (no remote images, fonts or files): draw pictures and icons with inline SVG, gradients or emoji. Real, specific copy, never lorem ipsum. Accessible: alt text, labels, good contrast. Works from 360 px wide. Match the other parts: the section's shared look, no repeated content. Navigation links point at the sections' ids.",
  ].join("\n\n");
}

/** A comment as the agent reads it: where it was pinned, and what the person said. */
export const commentLine = (c: BuildComment, i: number) => `${i + 1}. On ${c.excerpt ? `"${c.excerpt}"` : "this part"}: ${c.text}`;

/** The first write of a part the person already commented on while it waited. */
export const firstWritePrompt = (p: PartPlan, notes: BuildComment[]) =>
  notes.length ? `Write your part now (${p.id}). The person has already left these notes for it:\n${notes.map(commentLine).join("\n")}` : `Write your part now (${p.id}).`;

/** A part rewritten with the person's comments, keeping the rest. */
export const revisionPrompt = (p: BuildPart, notes: BuildComment[]) =>
  [
    `Your part (${p.id}) as you wrote it:\n${p.html}`,
    `The person watched it being built and commented on it:\n${notes.map(commentLine).join("\n")}`,
    "Rewrite your whole part with these changes and keep everything else that works. Same format as before: the optional <style>, then your part's HTML; nothing else.",
  ].join("\n\n");

const slug = (v: unknown, fallback: string) => {
  let id = String(v ?? "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || fallback;
  if (!/^[a-z]/.test(id)) id = `s-${id}`;
  return id.slice(0, 40);
};

/** The plan in Claude's reply, checked and tidied; throws a readable error when it isn't usable. */
export function parsePlan(text: string, agents: number): PagePlan {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("The planner agent didn't send a plan. Try again or reword the prompt.");
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new Error("The planner agent's plan couldn't be read. Try again.");
  }
  const o = (raw ?? {}) as Record<string, unknown>;
  const sections = outlineSections(Array.isArray(o.sections) ? o.sections : [], agents);
  if (sections.length < 2) throw new Error("The planner agent planned too few sections. Try again with more detail.");
  return {
    title: String(o.title ?? "Untitled page").slice(0, 120),
    lang: /^[a-z]{2}(-[a-z]{2})?$/i.test(String(o.lang ?? "")) ? String(o.lang) : "en",
    css: String(o.css ?? "").slice(0, 40_000),
    sections,
  };
}

/** The outline's sections, checked and tidied (the same ids however much of the list there is so far). */
export function outlineSections(list: unknown[], agents: number): SectionPlan[] {
  const used = new Set<string>();
  return list.slice(0, MAX_SECTIONS).map((x, i) => {
    const s = (x ?? {}) as Record<string, unknown>;
    let id = slug(s.id, `section-${i + 1}`);
    while (used.has(id)) id = `${id}-${i + 1}`;
    used.add(id);
    const brief = String(s.brief ?? "").slice(0, 1200);
    let parts = planParts(s.parts, agents);
    // A section planned without parts is one part, the whole width.
    if (!parts.length) parts = [{ id: "main", brief: brief || String(s.name ?? id), wide: true }];
    return { id, name: String(s.name ?? id).slice(0, 60), brief, css: String(s.css ?? "").slice(0, 8000), parts };
  });
}

/**
 * What the outline holds while it's still being written: its title and look once they're complete,
 * and every section whose JSON object is complete, so the planner can split those right away.
 */
export function streamedOutline(text: string): { title?: string; css?: string; sections: unknown[] } {
  const str = (name: string) => {
    const m = text.match(new RegExp(`"${name}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`));
    if (!m) return undefined;
    try {
      return JSON.parse(`"${m[1]}"`) as string;
    } catch {
      return undefined;
    }
  };
  const sections: unknown[] = [];
  const at = text.indexOf('"sections"');
  if (at >= 0) {
    const open = text.indexOf("[", at);
    let depth = 0;
    let from = -1;
    let quoted = false;
    for (let i = open + 1; open >= 0 && i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === "\\") i++;
        else if (c === '"') quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === "{") {
        if (depth++ === 0) from = i;
      } else if (c === "}" && --depth === 0 && from >= 0) {
        try {
          sections.push(JSON.parse(text.slice(from, i + 1)));
        } catch {
          break;
        }
      } else if (c === "]" && depth === 0) break;
    }
  }
  return { title: str("title"), css: str("css"), sections };
}

/** What an agent wrote, as it goes into the page: without code fences around it. */
export function cleanSection(text: string): string {
  return text
    .replace(/^\s*```[a-z]*\s*/i, "")
    .replace(/\s*```\s*$/i, "")
    .trim();
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const styleText = (css: string) => css.replace(/<\/style/gi, "<\\/style");

/** How a section's parts sit: a grid (each section's own css sets its columns), one column on phones. */
const PARTS_CSS = `.gen-parts{display:grid;gap:clamp(16px,3vw,32px);align-items:start}.gen-wide{grid-column:1/-1}.gen-part{min-width:0}
@media (max-width:720px){.gen-parts{grid-template-columns:1fr!important}.gen-part{grid-column:auto!important}}`;

/** What a section's HTML is made from: its id, its layout and its parts' HTML. */
export type SectionSource = { id: string; css: string; parts: { id: string; wide: boolean; html: string }[] };

/** A section's HTML from its parts (what's written of them so far): its layout, then each part in its grid cell. */
export function sectionHtml(s: SectionSource): string {
  const cells = s.parts
    .map((p) => `<div class="gen-part${p.wide ? " gen-wide" : ""}" data-agent-part="${esc(p.id)}">${cleanSection(p.html)}</div>`)
    .join("\n");
  return `<style>${styleText(s.css)}</style>\n<section data-agent-section="${esc(s.id)}" id="${esc(s.id)}"><div class="container"><div class="gen-parts">\n${cells}\n</div></div></section>`;
}

/** The shared styles every page built by agents has: its design system and the parts grid. */
export const pageCss = (plan: Pick<PagePlan, "css">) => `${plan.css}\n${PARTS_CSS}`;

/** The finished page: the design system in the head, then every section, in order. */
export function assemblePage(plan: Pick<PagePlan, "title" | "lang" | "css">, sections: SectionSource[], twCss = ""): string {
  return `<!doctype html>
<html lang="${esc(plan.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(plan.title)}</title>
<style>
${styleText(pageCss(plan))}
</style>
<style data-tw>${styleText(twCss)}</style>
</head>
<body>
${sections.map(sectionHtml).join("\n\n")}
</body>
</html>`;
}

// ---------- Changing a page the team built ----------

export type ParsedPage = { title: string; lang: string; css: string; sections: SectionSource[] };

/**
 * A page the team built (assemblePage's layout), read back into its design system and its sections'
 * parts, so a change can go to the agents of the parts it touches. Null for a page written another
 * way (one Claude), or one whose layout an edit has broken.
 */
export function parseAgentPage(html: string): ParsedPage | null {
  const head = html.match(/<head>[\s\S]*?<style>\n?([\s\S]*?)\n?<\/style>[\s\S]*?<\/head>/);
  if (!head) return null;
  const css = head[1].endsWith(PARTS_CSS) ? head[1].slice(0, -PARTS_CSS.length).replace(/\n$/, "") : head[1];
  const sections: SectionSource[] = [];
  // A section's own <style> never runs across a </style> (that would swallow the head's).
  const re = /<style>((?:(?!<\/style>)[\s\S])*?)<\/style>\s*<section data-agent-section="([^"]+)" id="[^"]*"><div class="container"><div class="gen-parts">\n([\s\S]*?)\n<\/div><\/div><\/section>/g;
  for (const m of html.matchAll(re)) {
    const parts = m[3].split(/\n(?=<div class="gen-part[ "])/).map((cell) => cell.match(/^<div class="gen-part( gen-wide)?" data-agent-part="([^"]+)">([\s\S]*)<\/div>$/));
    if (!parts.length || parts.some((p) => !p)) return null;
    // Pages changed before that was fixed carry copies of the head's styles in their first section: dropped.
    const own = m[1].split(/<\\?\/style>\s*<\/head>\s*<body>\s*<style>/).pop() ?? m[1];
    sections.push({ id: m[2], css: own, parts: parts.map((p) => ({ id: p![2], wide: Boolean(p![1]), html: p![3] })) });
  }
  if (!sections.length) return null;
  const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  return { title: decode(html.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "Untitled page"), lang: html.match(/<html lang="([^"]+)"/)?.[1] ?? "en", css, sections };
}

/** The lead agent picking which sections a change to the page touches. */
export function leadSystem(): string {
  return [
    "You lead a team of agents changing a webpage they built. The person asked for a change; you decide which sections it touches, and the team then rewrites those sections, one at a time.",
    'Reply with ONLY a JSON object, no explanation: {"sections": ["hero", "pricing"]}: the ids of the sections whose content or look has to change for it, in page order. As few as the change needs; every section only if it really concerns the whole page.',
  ].join("\n");
}

export const leadPrompt = (instruction: string, page: ParsedPage) =>
  [
    `The change: ${instruction}`,
    `The page's sections:\n${page.sections
      .map((s) => `- ${s.id}: ${s.parts.map((p) => p.html.replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()).join(" | ").slice(0, 300)}`)
      .join("\n")}`,
  ].join("\n\n");

/** The sections in the lead agent's reply that the page has, in page order; every section when it can't be read. */
export function parseLead(text: string, page: ParsedPage): string[] {
  try {
    const o = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) as { sections?: unknown };
    const want = new Set(Array.isArray(o.sections) ? o.sections.map(String) : []);
    const ids = page.sections.map((s) => s.id).filter((id) => want.has(id));
    if (ids.length) return ids;
  } catch {
    // Read below as "every section".
  }
  return page.sections.map((s) => s.id);
}

/**
 * An agent editing its part of a page that's already there (a change, or the person's comments): the
 * same context as writing it, but it replies with edits to what's there (find and replace), not a new
 * part, so the page is edited in place; UNCHANGED when there's nothing to do.
 */
export function partEditSystem(plan: PagePlan, s: SectionPlan, p: PartPlan): string {
  return [
    "You are one agent in a team that built a single-page website together; each agent looks after one part of it. The person wants something changed: you edit only your part, as it is, keeping everything else exactly as it is.",
    `The page: ${plan.title} (written in ${plan.lang}). Its sections: \n${plan.sections.map((x, i) => `${i + 1}. ${x.id}`).join("\n")}`,
    `The shared design system on the page:\n${plan.css}`,
    `The section your part is in: ${s.id}. Its layout:\n${s.css}`,
    `Your part: ${p.id}. It sits in its own grid cell (<div data-agent-part="${p.id}">), styled mostly with Tailwind CSS classes (the page's colours: bg-bg, bg-surface, text-fg, text-muted, bg-accent, text-accent, border-line; fonts font-head, font-body; rounded-brand, shadow-brand), with any styles of its own in a <style> whose selectors start with [data-agent-part="${p.id}"], and maybe a <script> for its interactions (keep it working). No network.`,
    `${EDIT_FORMAT}\nEach FIND is copied exactly from your part as it is now. If nothing in your part needs to change, reply with exactly ${UNCHANGED} instead.`,
  ].join("\n\n");
}

/** The request for an edit: the change (or the person's comments on this part), and the part as it is. */
export const editPrompt = (p: { id: string; html: string }, request: string) => [`What the person wants: ${request}`, `Your part (${p.id}) as it is now:\n${p.html}`].join("\n\n");

/** What an agent's edit reply makes of its part: the edited part, or the part as it was (UNCHANGED, or edits that don't fit). */
export function editedPart(before: string, reply: string): { html: string; changed: boolean; error?: string } {
  const text = reply.trim();
  if (!text || text.toUpperCase().startsWith(UNCHANGED)) return { html: before, changed: false };
  try {
    const html = cleanSection(applyEdits(before, text));
    return { html, changed: html !== before };
  } catch (e) {
    return { html: before, changed: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Said by an agent whose part a page-wide change doesn't concern. */
export const UNCHANGED = "UNCHANGED";

/** A part rewritten for a change to the page, or left as it is when the change isn't about it. */
export const changePrompt = (p: { id: string; html: string }, instruction: string) =>
  [
    `The person asked for this change to the page: ${instruction}`,
    `Your part (${p.id}) as it is now:\n${p.html}`,
    `If the change concerns your part, rewrite your whole part with it and keep everything else that works, in the same format as before (the optional <style>, then your part's HTML; nothing else). If it doesn't concern your part, reply with exactly ${UNCHANGED}.`,
  ].join("\n\n");
