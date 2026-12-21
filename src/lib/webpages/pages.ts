import "server-only";
import { and, desc, eq } from "drizzle-orm";
import sharp from "sharp";
import { z } from "zod";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { inspectThreePage } from "@/lib/animation/render";
import { applyEdits, EDIT_FORMAT, extractHtml } from "@/lib/animation/source";
import { runClaude } from "@/lib/claude-cli";
import { InputError } from "@/lib/generations";
import { deleteObject, putObject, publicUrl } from "@/lib/storage";
import { webPageEditRules, webPageSystem, webPageTitle } from "@/lib/webpages/page";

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
    .finally(() => progress.delete(id))
    .then(async (html) => {
      await db().update(webPages).set({ html, title: webPageTitle(html), status: "ready", error: null, updatedAt: new Date() }).where(eq(webPages.id, id));
      queueThumb(id);
    })
    .catch((e: unknown) =>
      db()
        .update(webPages)
        .set({ status: "failed", error: (e instanceof Error ? e.message : String(e)).slice(0, 500), updatedAt: new Date() })
        .where(eq(webPages.id, id)),
    )
    .catch((e: unknown) => console.error("[pages] couldn't save page", id, e));
}

/** Fast or Best for this one page; left out, Gen's saved setting decides (lib/claude-quality). */
const quality = z.enum(["fast", "best"]).optional();
/** Fix rounds after the first version: Gen runs the page and Claude fixes what it sees, up to this many times. */
export const MAX_ROUNDS = 5;
const rounds = z.number().int().min(0).max(MAX_ROUNDS).optional();

const promptInput = z.object({
  prompt: z.string().trim().min(1, "Describe the page").max(4000, "That's too long (4000 characters max)"),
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
        "Fix every error, and anything that looks broken, empty, cut off, cramped or not like what the page is for. Then make it closer to what it's for and more polished, keeping what already works.",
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

const changeInput = z.object({
  instruction: z.string().trim().min(1, "Describe the change").max(2000, "That's too long (2000 characters max)"),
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

export async function deleteWebPage(user: User, id: string): Promise<void> {
  const row = await own(user, id);
  if (!row) throw new InputError("Page not found");
  await db().delete(webPages).where(eq(webPages.id, row.id));
  if (row.thumbKey) await deleteObject(row.thumbKey).catch(() => {});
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
