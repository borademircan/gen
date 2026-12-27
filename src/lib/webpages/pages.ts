import "server-only";
import { and, desc, eq, inArray } from "drizzle-orm";
import sharp from "sharp";
import { z } from "zod";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { inspectThreePage, interactWithPage } from "@/lib/animation/render";
import { applyEdits, EDIT_FORMAT, extractHtml } from "@/lib/animation/source";
import { runClaude } from "@/lib/claude-cli";
import { InputError } from "@/lib/generations";
import { deleteObject, putObject, publicUrl } from "@/lib/storage";
import { createUpload } from "@/lib/uploads";
import { compileShorthand } from "@/lib/webpages/shorthand";
import { classesIn, tailwindCss } from "@/lib/webpages/tailwind";
import { webPageEditRules, webPageSystem, webPageTitle } from "@/lib/webpages/page";
import { forgetNotifications, notifyPage } from "@/lib/notifications";
import {
  MAX_AGENTS,
  MIN_AGENTS,
  assemblePage,
  buildView,
  cleanSection,
  commentLine,
  editedPart,
  editPrompt,
  firstWritePrompt,
  getBuild,
  leadPrompt,
  leadSystem,
  pageCss,
  parseAgentPage,
  parseLead,
  parsePlan,
  outlineSections,
  streamedOutline,
  type PagePlan,
  type SectionPlan,
  parseSectionPlan,
  sectionPlannerSystem,
  sectionPlanPrompt,
  sectionHtml,
  BASE_CSS,
  partEditSystem,
  partSystem,
  plannerSystem,
  setBuild,
  type AgentBuild,
  type BuildComment,
  type BuildPart,
  type BuildSection,
  type PartPlan,
} from "@/lib/webpages/agents";

// Pages: Claude writes a webpage from a prompt (on your Claude plan, so free), the same way as 3D pages
// (lib/three/pages): written here in the app, in the background, with optional fix rounds where Gen
// runs the page in a headless browser and Claude fixes what it sees. A revision makes a new page from
// the old one, so every version stays.

const { webPages } = schema;

export type WebPage = {
  id: string;
  parentId: string | null;
  isPrivate: boolean;
  prompt: string;
  title: string;
  status: "pending" | "ready" | "failed";
  error: string | null;
  createdAt: Date;
  /** A small still for the list, made once the page is ready. */
  thumbUrl: string | null;
  /** Its thumbnail is queued or being made. */
  thumbComing: boolean;
  /** While it's being written: the step it's on, when that last moved, and how much Claude has written in it. */
  progress: (WebProgress & { secondsIn: number; secondsSinceMoved: number }) | null;
};

export type WebProgress = { step: string; startedAt: Date; updatedAt: Date; chars: number };

// What each page being written is doing. In memory, on globalThis (see lib/three/pages): a page still
// pending without an entry here was cut off by a restart, so it's shown as failed.
const g = globalThis as typeof globalThis & { __webProgress?: Map<string, WebProgress> };
const progress = (g.__webProgress ??= new Map<string, WebProgress>());

function withAges(p: WebProgress | undefined) {
  if (!p) return null;
  const now = Date.now();
  return { ...p, secondsIn: Math.round((now - p.startedAt.getTime()) / 1000), secondsSinceMoved: Math.round((now - p.updatedAt.getTime()) / 1000) };
}

function setStep(id: string, step: string) {
  const now = new Date();
  progress.set(id, { step, startedAt: progress.get(id)?.startedAt ?? now, updatedAt: now, chars: 0 });
}

/** For Claude's streamed text: counts what it has written so far in this step. */
const counter = (id: string) => (text: string) => {
  const p = progress.get(id);
  if (p) progress.set(id, { ...p, chars: p.chars + text.length, updatedAt: new Date() });
};

function view(row: typeof webPages.$inferSelect): WebPage {
  const stale = row.status === "pending" && !progress.has(row.id);
  return {
    id: row.id,
    parentId: row.parentId,
    isPrivate: Boolean(row.privateTo),
    prompt: row.prompt,
    title: row.title || row.prompt.slice(0, 60),
    status: stale ? "failed" : row.status,
    error: stale ? "Gen restarted while this page was being written. Try again." : row.error,
    createdAt: row.createdAt,
    thumbUrl: row.thumbKey ? publicUrl(row.thumbKey) : null,
    thumbComing: thumbs.queued.has(row.id),
    progress: row.status === "pending" && !stale ? withAges(progress.get(row.id)) : null,
  };
}

const uuid = z.string().uuid();

async function own(user: User, id: string) {
  if (!uuid.safeParse(id).success) return null;
  const [row] = await db().select().from(webPages).where(and(eq(webPages.id, id), eq(webPages.userId, user.id)));
  return row ?? null;
}

export async function listWebPages(user: User): Promise<WebPage[]> {
  const rows = await db().select().from(webPages).where(eq(webPages.userId, user.id)).orderBy(desc(webPages.createdAt));
  for (const r of rows) if (r.status === "ready" && !r.thumbKey) queueThumb(r.id);
  return rows.map(view);
}

/** A page with its versions folded in (see latestVersions). */
export type PageLine = WebPage & { /** How many versions the page has. */ versions: number; /** The newest still among them (while a new version is written, the last one's). */ cover: string | null; /** Every version's id, newest first. */ ids: string[] };

/**
 * One entry per page instead of one per version: each line of revisions (a first page and every
 * version made from it) becomes its newest version, with how many versions it has. Newest first.
 */
export function latestVersions(all: WebPage[]): PageLine[] {
  const byId = new Map(all.map((p) => [p.id, p]));
  const rootOf = (p: WebPage) => {
    let r = p;
    for (let i = 0; r.parentId && byId.has(r.parentId) && i < 500; i++) r = byId.get(r.parentId)!;
    return r.id;
  };
  const lines = new Map<string, WebPage[]>();
  for (const p of all) {
    const k = rootOf(p);
    lines.set(k, [...(lines.get(k) ?? []), p]);
  }
  return [...lines.values()]
    .map((line) => {
      const sorted = [...line].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      // A version that failed is a dead end: the tile is the newest one that didn't.
      const top = sorted.find((p) => p.status !== "failed") ?? sorted[0];
      return { ...top, versions: sorted.length, cover: top.thumbUrl ?? sorted.find((p) => p.thumbUrl)?.thumbUrl ?? null, ids: sorted.map((p) => p.id) };
    })
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

export async function getWebPage(user: User, id: string): Promise<WebPage | null> {
  const row = await own(user, id);
  return row ? view(row) : null;
}

/** The page's HTML as Claude wrote it, when it's finished. */
export async function webPageHtml(user: User, id: string): Promise<string | null> {
  const row = await own(user, id);
  return row?.status === "ready" ? row.html : null;
}

/** Writes the page in the background and stores the result (or why it failed). */
function write(id: string, job: () => Promise<string>) {
  setStep(id, "Starting");
  void job()
    .then(withTailwind)
    .finally(() => progress.delete(id))
    .then(async (html) => {
      await db().update(webPages).set({ html, title: webPageTitle(html), status: "ready", error: null, updatedAt: new Date() }).where(eq(webPages.id, id));
      queueThumb(id);
      void notifyPage("web", id);
    })
    .catch(async (e: unknown) => {
      await db()
        .update(webPages)
        .set({ status: "failed", error: (e instanceof Error ? e.message : String(e)).slice(0, 500), updatedAt: new Date() })
        .where(eq(webPages.id, id));
      await notifyPage("web", id);
    })
    .catch((e: unknown) => console.error("[pages] couldn't save page", id, e));
}

/**
 * A page the team built, with the CSS for every Tailwind class now in it (in its <style data-tw>, added
 * when missing): run on every finished version, so classes a reviewer or a change added are styled too.
 */
async function withTailwind(html: string): Promise<string> {
  if (!html.includes("data-agent-section")) return html;
  const css = (await tailwindCss(classesIn(html))).replace(/<\/style/gi, "<\\/style");
  const slot = /<style data-tw>[\s\S]*?<\/style>/;
  if (slot.test(html)) return html.replace(slot, () => `<style data-tw>${css}</style>`);
  const at = html.indexOf("</head>");
  return at < 0 ? html : `${html.slice(0, at)}<style data-tw>${css}</style>\n${html.slice(at)}`;
}

/** Fast or Best for this one page; left out, Gen's saved setting decides (lib/claude-quality). */
const quality = z.enum(["fast", "best"]).optional();
/** Fix rounds after the first version: Gen runs the page and Claude fixes what it sees, up to this many times. */
export const MAX_ROUNDS = 5;
const rounds = z.number().int().min(0).max(MAX_ROUNDS).optional();

const promptInput = z.object({
  prompt: z.string().trim().min(1, "Describe the page").max(20_000, "That's too long (20,000 characters max)"),
  quality,
  rounds,
});

const NO_CHANGES = "NO CHANGES";

/**
 * Fix rounds: each runs the page in a headless browser (1280×720, no network) and gives Claude its
 * errors and a screenshot of the top of the page, plus what it's for; Claude sends fixes in the edit
 * format, or says it's fine (then the rounds stop early). A round that can't run or whose fixes don't
 * apply keeps the page as it was and ends the rounds; the page never fails because of a round.
 */
async function fixRounds(id: string, html: string, goal: string, n: number, q: "fast" | "best" | undefined): Promise<string> {
  let page = html;
  for (let round = 1; round <= n; round++) {
    setStep(id, `Fix round ${round} of ${n}: running the page`);
    let check;
    try {
      check = await inspectThreePage(page, { at: [1500] });
    } catch (e) {
      console.error("[pages] couldn't run the page for a fix round", id, e);
      break;
    }
    setStep(id, `Fix round ${round} of ${n}: Claude is fixing what it saw${check.errors.length ? ` (${check.errors.length} problem${check.errors.length === 1 ? "" : "s"} reported)` : ""}`);
    const { text } = await runClaude({
      onTextDelta: counter(id),
      prompt: [
        `Fix round ${round} of ${n}. The page is for: ${goal}`,
        check.errors.length ? `When Gen ran it (1280x720, no network), it reported:\n- ${check.errors.join("\n- ")}` : "When Gen ran it (1280x720, no network), it reported no errors or warnings.",
        "The image is a screenshot of the top of the page 1.5 s after it loaded.",
        "Fix every error, and anything that looks broken, empty, cut off, cramped or not like what the page is for, keeping what already works. Change only what needs it: don't restyle or rewrite parts that are fine.",
        `If nothing needs changing, reply with just ${NO_CHANGES}.`,
        `Current page:\n${page}`,
      ].join("\n\n"),
      images: check.shots.map((data) => ({ data, contentType: "image/jpeg" })),
      systemPrompt: [webPageEditRules(), EDIT_FORMAT].join("\n"),
      maxTurns: 1,
      effort: "medium",
      quality: q,
    });
    if (text.trim().toUpperCase().startsWith(NO_CHANGES)) break;
    try {
      page = applyEdits(page, text);
    } catch (e) {
      console.error("[pages] a fix round's changes didn't apply", id, e);
      break;
    }
  }
  return page;
}

const REVIEW_RULES = [
  "You review one section of a webpage your team of agents just built. You get a screenshot of the section as Gen rendered it (1280 px wide, no network) and the section's HTML.",
  "Fix only what is clearly wrong: broken or overlapping layout, text cut off or overflowing, empty or missing pieces, unreadable contrast, a grid that doesn't fit its content, the errors Gen reported. Don't restyle, rewrite or 'improve' anything that works.",
  'Keep the wrappers exactly as they are (the <section data-agent-section>, .container, .gen-parts and every <div class="gen-part" data-agent-part>): change what is inside them, or the <style>.',
  `If nothing is clearly wrong, reply with just ${NO_CHANGES}. Otherwise:`,
  EDIT_FORMAT.replace("the current page", "the section's HTML"),
].join("\n");

/**
 * The team's review: Gen runs the page and screenshots every section; then a reviewer per section looks
 * at its own, all at once, and fixes only what's wrong (small edits). Each fix shows in the live view as
 * it lands. Stops early when a round changes nothing.
 */
export async function teamReview(id: string, b: AgentBuild, html: string, goal: string, n: number, q: "fast" | "best" | undefined): Promise<string> {
  let page = html;
  for (let round = 1; round <= n; round++) {
    const current = parseAgentPage(page);
    if (!current) break;
    setStep(id, `Review ${round} of ${n}: running the page`);
    let check;
    try {
      check = await inspectThreePage(page, { at: [1200], sections: current.sections.map((sec) => sec.id) });
    } catch (e) {
      console.error("[pages] couldn't run the page for a review", id, e);
      break;
    }
    setStep(id, `Review ${round} of ${n}: ${current.sections.length} reviewers are checking their sections`);
    let changed = 0;
    await Promise.all(
      current.sections.map(async (sec) => {
        const live = b.sections.find((x) => x.id === sec.id);
        const mark = (st: "writing" | "done") => {
          if (!live) return;
          live.status = st;
          for (const pt of live.parts) pt.status = st;
        };
        const before = sectionHtml(sec);
        const shot = check.sectionShots?.[sec.id];
        mark("writing");
        try {
          const r = await runClaude({
            prompt: [
              `Review ${round} of ${n}. The page is for: ${goal.slice(0, 3000)}`,
              check.errors.length ? `When Gen ran the page, it reported:\n- ${check.errors.join("\n- ")}` : "When Gen ran the page, it reported no errors.",
              shot ? `The image is the section "${sec.id}" as rendered.` : `There's no screenshot of "${sec.id}" (it wasn't visible or is very tall): judge from the HTML.`,
              `The section's HTML:\n${before}`,
            ].join("\n\n"),
            images: shot ? [{ data: shot, contentType: "image/jpeg" }] : [],
            systemPrompt: REVIEW_RULES,
            maxTurns: 1,
            effort: "low",
            thinking: false,
            quality: q,
            onTextDelta: counter(id),
          });
          if (r.text.trim().toUpperCase().startsWith(NO_CHANGES)) return;
          const after = applyEdits(before, r.text);
          // A fix that broke the section's wrappers would make the page unreadable for later changes.
          const intact = after.includes(`data-agent-section="${sec.id}"`) && sec.parts.every((pt) => after.includes(`data-agent-part="${pt.id}"`));
          if (!intact || !page.includes(before)) return;
          page = page.replace(before, () => after);
          changed++;
          const fixed = parseAgentPage(page)?.sections.find((x) => x.id === sec.id);
          if (live && fixed) for (const pt of fixed.parts) {
            const lp = live.parts.find((x) => x.id === pt.id);
            if (lp) lp.html = pt.html;
          }
        } catch (e) {
          console.error(`[pages] the reviewer of ${sec.id} couldn't fix it on page ${id}:`, e instanceof Error ? e.message : e);
        } finally {
          mark("done");
        }
      }),
    );
    if (!changed) break;
    page = await withTailwind(page);
  }
  return page;
}

/** A new webpage from a prompt. Returns at once; the page is written in the background. */
export async function createWebPage(user: User, raw: unknown): Promise<WebPage> {
  const parsed = promptInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const { prompt, quality: q } = parsed.data;
  const [row] = await db().insert(webPages).values({ userId: user.id, prompt }).returning();
  write(row.id, async () => {
    setStep(row.id, "Claude is writing the page");
    const { text } = await runClaude({ prompt, systemPrompt: webPageSystem(), maxTurns: 1, effort: "medium", quality: q, onTextDelta: counter(row.id) });
    const html = extractHtml(text);
    if (!html) throw new Error("Claude didn't write an HTML page. Try again or reword the prompt.");
    return fixRounds(row.id, html, prompt, parsed.data.rounds ?? 0, q);
  });
  return view(row);
}

const agentsInput = promptInput.extend({ agents: z.number().int().min(MIN_AGENTS).max(MAX_AGENTS).default(6) });

/**
 * A new webpage built by a team of agents, live. A planner agent writes the design system and plans the
 * sections, each split into parts; then the whole team builds one section at a time (each agent one part,
 * all at once, streaming into the live build that the page's builder view draws) and moves on to the
 * next. Comments the person pins go to the agent of that part. Fix rounds after are the reviewer.
 * Returns at once; the page is built in the background.
 */
export async function buildWebPageWithAgents(user: User, raw: unknown): Promise<WebPage> {
  const parsed = agentsInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const { prompt, quality: q, agents } = parsed.data;
  const [row] = await db().insert(webPages).values({ userId: user.id, prompt }).returning();
  const b: AgentBuild = { phase: "planning", title: "", css: "", sections: [], agents, startedAt: Date.now(), comments: [], brief: prompt.slice(0, 4000) };
  setBuild(row.id, b);
  write(row.id, async () => {
    try {
      setStep(row.id, "The planner agent is planning the page");
      b.planText = "";
      // The plan fills in as the outline streams: the look first, then each section, which the planner
      // starts splitting into parts right away (a few at once), before the outline is even finished.
      const plan: PagePlan = { title: "", lang: "en", css: "", sections: [] };
      const asParts = (parts: PartPlan[]): BuildPart[] => parts.map((pt, i) => ({ ...pt, agent: i + 1, status: "waiting", html: "" }));
      const planned: Promise<void>[] = [];
      let splitting = 0;
      const turns: (() => void)[] = [];
      const planSection = async (i: number) => {
        while (splitting >= 3) await new Promise<void>((r) => turns.push(r));
        splitting++;
        const sec = b.sections[i];
        sec.planning = true;
        try {
          const r = await runClaude({
            prompt: sectionPlanPrompt(plan.sections[i]),
            systemPrompt: sectionPlannerSystem(plan, agents),
            maxTurns: 1,
            effort: "low",
            thinking: false,
            quality: q,
            onTextDelta: counter(row.id),
          });
          plan.sections[i] = parseSectionPlan(r.text, agents, plan.sections[i]);
        } catch (e) {
          console.error(`[pages] the planner couldn't split ${sec.id} on page ${row.id}:`, e instanceof Error ? e.message : e);
        } finally {
          splitting--;
          turns.shift()?.();
        }
        Object.assign(sec, { brief: plan.sections[i].brief, css: plan.sections[i].css, parts: asParts(plan.sections[i].parts), planning: false });
      };
      const addSections = (secs: SectionPlan[]) => {
        for (let i = plan.sections.length; i < secs.length; i++) {
          plan.sections.push(secs[i]);
          b.sections.push({ ...secs[i], css: "", status: "waiting", html: "", parts: [] });
          b.phase = "building";
          planned[i] = planSection(i);
        }
      };
      const setLook = (title: string, css: string) => {
        plan.title = title;
        // The outline's look on top of the shared base.
        plan.css = `${BASE_CSS}\n${css}`;
        Object.assign(b, { title, css: pageCss(plan) });
      };
      const outlined = await runClaude({
        prompt,
        systemPrompt: plannerSystem(agents),
        maxTurns: 1,
        effort: "low",
        thinking: false,
        quality: q,
        onTextDelta: (t) => {
          // The plan as it's written, for the live view's wireframe.
          if ((b.planText?.length ?? 0) < 80_000) b.planText = (b.planText ?? "") + t;
          counter(row.id)(t);
          if (!t.includes('"') && !t.includes("}")) return;
          const so = streamedOutline(b.planText ?? "");
          if (!plan.css && so.css !== undefined) setLook(so.title ?? "", so.css);
          if (plan.css) addSections(outlineSections(so.sections, agents));
        },
      });
      const final = parsePlan(outlined.text, agents);
      if (!plan.css) setLook(final.title, final.css);
      plan.title = final.title;
      plan.lang = final.lang;
      b.title = final.title;
      addSections(final.sections);
      b.planText = undefined;
      b.planThinking = undefined;
      b.phase = "building";
      // The notes waiting for one part: pinned to it, or to its section as a whole.
      const queued = (sec: BuildSection, pt: BuildPart) => b.comments.filter((c) => c.section === sec.id && (c.part === pt.id || !c.part) && c.status === "queued");
      const writePart = async (planSec: (typeof plan.sections)[number], sec: BuildSection, pt: BuildPart, revising: boolean) => {
        const notes = queued(sec, pt);
        if (revising && !notes.length) return;
        for (const c of notes) c.status = "applying";
        if (revising) {
          // The person's comments on a part already written: its agent edits it in place.
          pt.status = "writing";
          try {
            const r = await runClaude({
              prompt: editPrompt(pt, notes.map(commentLine).join("\n")),
              systemPrompt: partEditSystem(plan, planSec, pt),
              maxTurns: 1,
              effort: "medium",
              quality: q,
              onTextDelta: counter(row.id),
            });
            const out = editedPart(pt.html, r.text);
            pt.html = out.html;
            for (const c of notes) c.status = out.error ? "failed" : "done";
          } catch (e) {
            for (const c of notes) c.status = "failed";
            console.error(`[pages] agent ${pt.agent} couldn't take in comments on ${sec.id}/${pt.id}:`, e instanceof Error ? e.message : e);
          }
          pt.status = "done";
          return;
        }
        const before = pt.html;
        pt.status = "writing";
        pt.html = "";
        pt.src = "";
        try {
          const r = await runClaude({
            prompt: firstWritePrompt(pt, notes),
            systemPrompt: partSystem(plan, planSec, pt),
            maxTurns: 1,
            effort: "low",
            thinking: false,
            quality: q,
            onTextDelta: (t) => {
              pt.src += t;
              // The part in shorthand, compiled line by line, so it shows on the page as it's written.
              if (t.includes("\n")) pt.html = compileShorthand(pt.src ?? "", { partial: true }).html;
              counter(row.id)(t);
            },
          });
          pt.src = r.text || pt.src;
          pt.html = cleanSection(compileShorthand(pt.src ?? "").html) || before;
          pt.status = pt.html ? "done" : "failed";
          for (const c of notes) c.status = pt.status === "done" ? "done" : "failed";
        } catch (e) {
          pt.html = before;
          pt.status = before ? "done" : "failed";
          pt.error = e instanceof Error ? e.message : String(e);
          for (const c of notes) c.status = "failed";
          console.error(`[pages] agent ${pt.agent} (${sec.id}/${pt.id}) failed on page ${row.id}:`, pt.error);
        }
      };
      // The team: every agent takes the next part in page order as soon as it's free, so nobody waits for
      // the slowest part of a section; the planner keeps splitting the sections ahead of them.
      let at = 0;
      let next = 0;
      const take = async (): Promise<{ i: number; sec: BuildSection; pt: BuildPart } | null> => {
        for (;;) {
          if (at >= b.sections.length) return null;
          const i = at;
          await planned[i];
          if (at !== i) continue;
          const sec = b.sections[i];
          if (next < sec.parts.length) return { i, sec, pt: sec.parts[next++] };
          at++;
          next = 0;
        }
      };
      const agentAt = async (n: number) => {
        for (let job = await take(); job; job = await take()) {
          const { i, sec, pt } = job;
          pt.agent = n;
          if (sec.status === "waiting") sec.status = "writing";
          setStep(row.id, `The team is building section ${i + 1} of ${b.sections.length}: ${sec.name}`);
          await writePart(plan.sections[i], sec, pt, false);
          if (sec.parts.every((x) => x.status === "done" || x.status === "failed")) sec.status = sec.parts.some((x) => x.status === "done") ? "done" : "failed";
        }
      };
      await Promise.all(Array.from({ length: agents }, (_, k) => agentAt(k + 1)));
      // Comments on parts already written: their agents rewrite them, live, until none wait. A short
      // pause first catches a comment still being typed.
      for (let idle = 0; idle < 2; ) {
        const todo = b.sections.flatMap((sec, i) => sec.parts.filter((pt) => pt.status === "done" && queued(sec, pt).length).map((pt) => ({ sec, pt, i })));
        if (!todo.length) {
          idle++;
          await new Promise((r) => setTimeout(r, 2500));
          continue;
        }
        idle = 0;
        for (const t of todo) t.sec.status = "writing";
        await Promise.all(todo.map((t) => writePart(plan.sections[t.i], t.sec, t.pt, true)));
        for (const t of todo) t.sec.status = "done";
      }
      const written = b.sections.filter((sec) => sec.status === "done");
      if (written.length < Math.ceil(b.sections.length / 2)) throw new Error(`Only ${written.length} of ${b.sections.length} sections came out. Try again.`);
      let html = await withTailwind(assemblePage(plan, written));
      if (parsed.data.rounds) {
        b.phase = "reviewing";
        html = await teamReview(row.id, b, html, prompt, parsed.data.rounds, q);
      }
      b.phase = "done";
      setBuild(row.id, b);
      return html;
    } catch (e) {
      b.phase = "failed";
      b.error = e instanceof Error ? e.message : String(e);
      setBuild(row.id, b);
      throw e;
    }
  });
  return view(row);
}

/**
 * A comment the person pinned to part of a page. While a team of agents is building it, it goes to the
 * agent of that part (in its brief if it hasn't started, as a rewrite once it has): returns the comment.
 * On a finished page it makes a new version with that change (one Claude edit): returns that page.
 */
export async function commentOnWebPage(user: User, id: string, raw: unknown): Promise<{ comment?: BuildComment; page?: WebPage }> {
  const parsed = z
    .object({
      section: z.string().max(60).default(""),
      part: z.string().max(60).default(""),
      path: z.string().max(400).default(""),
      excerpt: z.string().max(200).default(""),
      text: z.string().trim().min(1, "Write the comment").max(1000, "Keep comments under 1,000 characters"),
    })
    .safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid comment");
  const row = await own(user, id);
  if (!row) throw new InputError("Page not found");
  const c = parsed.data;
  const b = getBuild(row.id);
  if (b && (b.phase === "planning" || b.phase === "building")) {
    const sec = b.sections.find((s) => s.id === c.section);
    if (!sec) throw new InputError(b.phase === "planning" ? "The team hasn't started on the sections yet: comment once they appear" : "Click inside one of the sections to comment on it");
    const part = sec.parts.some((pt) => pt.id === c.part) ? c.part : "";
    const comment: BuildComment = { id: crypto.randomUUID(), n: b.comments.length + 1, ...c, part, status: "queued" };
    b.comments.push(comment);
    return { comment };
  }
  if (row.status !== "ready") throw new InputError("Wait until the page is finished, then comment on it");
  // A page the team built: the comment goes to the agent of the part (or the team of the section), live.
  const note = c.excerpt ? `On "${c.excerpt}": ${c.text}` : c.text;
  const byAgents = row.html ? reviseWithAgents(user, row, note.slice(0, 8000), c.section ? { section: c.section, part: c.part } : null) : null;
  if (byAgents) return { page: await byAgents };
  const where = [c.excerpt ? `the part that reads "${c.excerpt}"` : "this part", c.section ? `in the "${c.section}" section` : "", c.path ? `(element ${c.path})` : ""].filter(Boolean).join(" ");
  return { page: await changeWebPage(user, row.id, { instruction: `At ${where}: ${c.text}`.slice(0, 8000) }) };
}

/**
 * A new version of a page the team built, changed by the team, live: a lead agent picks the sections
 * the change touches (or the person pinned it to a section or part), then the team rewrites them one
 * section at a time, each agent its own part, while the rest of the page shows as it is. Null for a
 * page written another way, which a single Claude edit changes instead.
 */
function reviseWithAgents(user: User, src: typeof webPages.$inferSelect, instruction: string, target: { section: string; part: string } | null, q?: "fast" | "best"): Promise<WebPage> | null {
  const page = src.html ? parseAgentPage(src.html) : null;
  if (!page) return null;
  const wanted = target?.section;
  if (wanted && !page.sections.some((x) => x.id === wanted)) target = null;
  return (async () => {
    const [row] = await db().insert(webPages).values({ userId: user.id, parentId: src.id, privateTo: src.privateTo, prompt: instruction, title: src.title }).returning();
    const team = page.sections.reduce((m, x) => Math.max(m, x.parts.length), 1);
    const b: AgentBuild = {
      phase: target ? "building" : "planning",
      title: page.title,
      css: pageCss(page),
      agents: team,
      startedAt: Date.now(),
      comments: [],
      brief: instruction.slice(0, 4000),
      sections: page.sections.map((x) => ({ ...x, name: x.id, brief: "", status: "done", html: "", parts: x.parts.map((pt, i) => ({ ...pt, brief: "", agent: i + 1, status: "done" })) })),
    };
    setBuild(row.id, b);
    const planOf = (sec: BuildSection) => ({ id: sec.id, name: sec.name, brief: sec.brief, css: sec.css, parts: sec.parts.map((pt) => ({ id: pt.id, brief: pt.brief, wide: pt.wide })) });
    const plan = { title: page.title, lang: page.lang, css: page.css, sections: b.sections.map(planOf) };
    write(row.id, async () => {
      try {
        let ids = target ? [target.section] : page.sections.map((x) => x.id);
        if (!target) {
          setStep(row.id, "The lead agent is deciding what the change touches");
          const lead = await runClaude({ prompt: leadPrompt(instruction, page), systemPrompt: leadSystem(), maxTurns: 1, effort: "medium", quality: q, onTextDelta: counter(row.id) });
          ids = parseLead(lead.text, page);
        }
        b.phase = "building";
        for (const id of ids) {
          const sec = b.sections.find((x) => x.id === id)!;
          setStep(row.id, `The team is changing ${sec.name}`);
          sec.status = "writing";
          const parts = target?.part ? sec.parts.filter((pt) => pt.id === target!.part) : sec.parts;
          await Promise.all(
            parts.map(async (pt) => {
              // Edited in place: the part stays as it is on screen while its agent works on it, and
              // changes when its edits land (or stays when the change isn't about it).
              pt.status = "writing";
              try {
                const r = await runClaude({
                  prompt: editPrompt(pt, instruction),
                  systemPrompt: partEditSystem(plan, planOf(sec), pt),
                  maxTurns: 1,
                  effort: "medium",
                  quality: q,
                  onTextDelta: counter(row.id),
                });
                const out = editedPart(pt.html, r.text);
                if (out.error) console.error(`[pages] agent ${pt.agent}'s edits to ${sec.id}/${pt.id} didn't fit:`, out.error);
                pt.html = out.html;
              } catch (e) {
                console.error(`[pages] agent ${pt.agent} couldn't change ${sec.id}/${pt.id}:`, e instanceof Error ? e.message : e);
              }
              pt.status = "done";
            }),
          );
          sec.status = "done";
        }
        b.phase = "done";
        setBuild(row.id, b);
        return assemblePage(page, b.sections);
      } catch (e) {
        b.phase = "failed";
        b.error = e instanceof Error ? e.message : String(e);
        setBuild(row.id, b);
        throw e;
      }
    });
    return view(row);
  })();
}

const SHOT_DEVICES = { desktop: [1280, 800], tablet: [768, 1024], phone: [390, 844] } as const;
const shotInput = z.object({
  device: z.enum(["desktop", "tablet", "phone"]).default("desktop"),
  /** "full": the whole page; "screen": what shows on first load; or a section's id. */
  part: z.string().trim().max(60).default("full"),
  seconds: z.number().min(0.5).max(20).default(1.5),
});

/**
 * A screenshot of a finished webpage: Gen runs it on the server (no network) at a desktop, tablet or
 * phone width and saves a PNG to the library: the whole page, the first screen, or one section by its
 * id. Returns the image too, so the Assistant can see it.
 */
export async function screenshotWebPage(user: User, id: string, raw: unknown) {
  const parsed = shotInput.safeParse(raw ?? {});
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const row = await own(user, id);
  if (!row || row.status !== "ready" || !row.html) throw new InputError("That webpage isn't ready yet (or doesn't exist)");
  const [width, height] = SHOT_DEVICES[parsed.data.device];
  const { part } = parsed.data;
  const check = await inspectThreePage(row.html, {
    width,
    height,
    at: [Math.round(parsed.data.seconds * 1000)],
    png: true,
    full: part === "full",
    section: part !== "full" && part !== "screen" ? part : undefined,
  });
  const png = check.shots[0];
  if (!png) throw new Error("Gen couldn't take the screenshot");
  const meta = await sharp(png).metadata();
  const asset = await createUpload(user, new File([new Uint8Array(png)], `${(row.title || "webpage").replace(/[^\w-]+/g, "-").slice(0, 40)}.png`, { type: "image/png" }), { private: Boolean(row.privateTo) });
  return { asset, png, width: meta.width ?? width, height: meta.height ?? height, errors: check.errors };
}

const target = { selector: z.string().max(300).optional(), text: z.string().max(200).optional() };
const actionSchema = z.discriminatedUnion("do", [
  z.object({ do: z.enum(["click", "hover", "read"]), ...target }),
  z.object({ do: z.enum(["type", "select"]), ...target, value: z.string().max(2000) }),
  z.object({ do: z.literal("press"), key: z.string().max(30) }),
  z.object({ do: z.literal("scroll"), ...target, y: z.number().min(0).max(100_000).optional() }),
  z.object({ do: z.literal("wait"), seconds: z.number().min(0).max(10) }),
  z.object({ do: z.literal("screenshot") }),
]);
const useInput = z.object({ device: z.enum(["desktop", "tablet", "phone"]).default("desktop"), actions: z.array(actionSchema).min(1).max(20) });

/**
 * Uses a finished webpage like a person would (clicks, typing, scrolling, hovering, reading text),
 * so the Assistant can check that what it made works. Screenshots go to the library.
 */
export async function operateWebPage(user: User, id: string, raw: unknown) {
  const parsed = useInput.safeParse(raw ?? {});
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const row = await own(user, id);
  if (!row || row.status !== "ready" || !row.html) throw new InputError("That webpage isn't ready yet (or doesn't exist)");
  const [width, height] = SHOT_DEVICES[parsed.data.device];
  const r = await interactWithPage(row.html, { width, height, actions: parsed.data.actions, mobile: parsed.data.device === "phone" });
  const name = (row.title || "webpage").replace(/[^\w-]+/g, "-").slice(0, 40);
  const assets = await Promise.all(r.shots.map((png, i) => createUpload(user, new File([new Uint8Array(png)], `${name}-step-${i + 1}.jpg`, { type: "image/jpeg" }), { private: Boolean(row.privateTo) })));
  return { log: r.log, errors: r.errors, shots: r.shots, assets, width, height };
}

/** A page's live build (the team and what it has written so far), while a team of agents builds it. */
export async function webPageBuild(user: User, id: string): Promise<AgentBuild | null> {
  const row = await own(user, id);
  const b = row ? getBuild(row.id) : null;
  if (!b) return null;
  const v = buildView(b);
  // The live view styles the Tailwind classes written so far.
  v.twCss = await tailwindCss(classesIn(b.sections.flatMap((sec) => sec.parts.map((pt) => pt.html)).join("")));
  return v;
}

const changeInput = z.object({
  instruction: z.string().trim().min(1, "Describe the change").max(8000, "That's too long (8,000 characters max)"),
  quality,
  rounds,
});

/** A new page made from a finished one with a change (a revision). The original stays as it is. */
export async function changeWebPage(user: User, id: string, raw: unknown): Promise<WebPage> {
  const parsed = changeInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const src = await own(user, id);
  if (!src) throw new InputError("Page not found");
  if (src.status !== "ready" || !src.html) throw new InputError("Wait until the page is finished before changing it.");
  const { instruction, quality: q } = parsed.data;
  // A page the team built: the team makes the change too, live.
  const byAgents = reviseWithAgents(user, src, instruction, null, q);
  if (byAgents) return byAgents;
  const before = src.html;
  const [row] = await db().insert(webPages).values({ userId: user.id, parentId: src.id, privateTo: src.privateTo, prompt: instruction, title: src.title }).returning();
  write(row.id, async () => {
    setStep(row.id, "Claude is making the change");
    const { text } = await runClaude({
      onTextDelta: counter(row.id),
      prompt: `Change: ${instruction}\n\nCurrent page:\n${before}`,
      systemPrompt: [webPageEditRules(), EDIT_FORMAT].join("\n"),
      maxTurns: 1,
      effort: "medium",
      quality: q,
    });
    return fixRounds(row.id, applyEdits(before, text), `${src.prompt} — changed: ${instruction}`, parsed.data.rounds ?? 0, q);
  });
  return view(row);
}

export async function deleteWebPage(user: User, id: string, opts: { allVersions?: boolean } = {}): Promise<void> {
  const row = await own(user, id);
  if (!row) throw new InputError("Page not found");
  const line = opts.allVersions ? latestVersions(await listWebPages(user)).find((l) => l.ids.includes(row.id))?.ids ?? [row.id] : [row.id];
  const rows = await db().select({ id: webPages.id, thumbKey: webPages.thumbKey }).from(webPages).where(and(eq(webPages.userId, user.id), inArray(webPages.id, line)));
  await db().delete(webPages).where(and(eq(webPages.userId, user.id), inArray(webPages.id, line)));
  await forgetNotifications(rows.map((r) => `web:${r.id}`));
  for (const r of rows) if (r.thumbKey) await deleteObject(r.thumbKey).catch(() => {});
}

const thumbKey = (id: string) => `pages/${id}/thumb.webp`;

// Thumbnails are made one at a time (each runs the page in Chromium), shared on globalThis like progress.
const tg = globalThis as typeof globalThis & { __webThumbs?: { queued: Set<string>; failed: Set<string>; chain: Promise<void> } };
const thumbs = (tg.__webThumbs ??= { queued: new Set(), failed: new Set(), chain: Promise.resolve() });

function queueThumb(id: string) {
  if (thumbs.queued.has(id) || thumbs.failed.has(id)) return;
  thumbs.queued.add(id);
  thumbs.chain = thumbs.chain
    .then(() => makeThumb(id))
    .catch(() => void thumbs.failed.add(id))
    .finally(() => void thumbs.queued.delete(id));
}

/** A 640×360 WebP still of the top of the page, 1.5 s after it loads. */
async function makeThumb(id: string) {
  const [row] = await db().select().from(webPages).where(eq(webPages.id, id));
  if (!row || row.status !== "ready" || row.thumbKey || !row.html) return;
  const still = (await inspectThreePage(row.html, { width: 1280, height: 720, at: [1500], png: true })).shots[0];
  if (!still) throw new Error("No still for this page");
  const webp = await sharp(still).resize(640, 360, { fit: "cover", position: "top" }).webp({ quality: 80 }).toBuffer();
  await putObject(thumbKey(id), webp, "image/webp");
  await db().update(webPages).set({ thumbKey: thumbKey(id) }).where(eq(webPages.id, id));
}
