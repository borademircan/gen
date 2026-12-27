import "server-only";
import { and, desc, eq } from "drizzle-orm";
import sharp from "sharp";
import { z } from "zod";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { inspectThreePage } from "@/lib/animation/render";
import { applyEdits, EDIT_FORMAT, extractHtml } from "@/lib/animation/source";
import { runClaude } from "@/lib/claude-cli";
import { createVideoGeneration, InputError } from "@/lib/generations";
import { deleteObject, putObject, publicUrl, readObject } from "@/lib/storage";
import { BLENDER_SYSTEM, extractPython, modelViewerHtml, runBlender, scriptTitle, skyFromRender, type BlenderRun } from "@/lib/three/blender";
import { editRules, interactiveSystem, pageTitle, withThreeImports, type PageKind } from "@/lib/three/page";
import { createUpload } from "@/lib/uploads";
import { forgetNotifications, notifyPage } from "@/lib/notifications";

// 3D pages: Claude writes an interactive three.js page from a prompt (on your Claude plan, so free).
// It's written here in the app, in the background: the page shows "writing" until it's done. A change
// makes a new page from the old one, so nothing is lost. A page can be recorded to a 3D video.

const { threePages } = schema;

/**
 * A page still "writing" that this run of Gen isn't making (it's not in `progress`) was cut off by a
 * restart, so it's shown as failed. A page being made is never cut off by time: large scenes can
 * take Claude well over 15 minutes. (A page gets its entry the moment it's saved: write() sets it.)
 */

export type ThreePage = {
  id: string;
  parentId: string | null;
  isPrivate: boolean;
  prompt: string;
  title: string;
  status: "pending" | "ready" | "failed";
  error: string | null;
  createdAt: Date;
  /** "blender": a Blender model (its viewer is the page); renderUrl is its Cycles still and modelUrl its GLB. */
  engine: "three" | "panorama" | "blender";
  renderUrl: string | null;
  /** A small still for the list, made once the page is ready. */
  thumbUrl: string | null;
  /** Its thumbnail is queued or being made. */
  thumbComing: boolean;
  modelUrl: string | null;
  /** While it's being made: the step it's on, when that last moved, and how much Claude has written in it. */
  progress: (ThreeProgress & { secondsIn: number; secondsSinceMoved: number }) | null;
  /** Its share link: off, open to anyone with it, or with a password; path is /s/3d/<token> while it's shared. */
  share: { mode: "off" | "public" | "password"; path: string | null };
};

export type ThreeProgress = { step: string; startedAt: Date; updatedAt: Date; chars: number };

// What each page being made is doing. Kept in memory: pages are made in this process, so a page
// pending without an entry here was cut off by a restart. On globalThis because Next bundles API
// routes and pages separately, each with its own copy of this module: a plain Map made in the
// route that starts a page was empty in the page that shows it, which called every page restarted.
const g = globalThis as typeof globalThis & { __threeProgress?: Map<string, ThreeProgress> };
const progress = (g.__threeProgress ??= new Map<string, ThreeProgress>());

/** Progress as of now: how long it's been going, and since it last moved. */
function withAges(p: ThreeProgress | undefined) {
  if (!p) return null;
  const now = Date.now();
  return { ...p, secondsIn: Math.round((now - p.startedAt.getTime()) / 1000), secondsSinceMoved: Math.round((now - p.updatedAt.getTime()) / 1000) };
}

/** The page has moved on to `step` (its written-characters count starts again). */
function setStep(id: string, step: string) {
  const now = new Date();
  progress.set(id, { step, startedAt: progress.get(id)?.startedAt ?? now, updatedAt: now, chars: 0 });
}

/** For Claude's streamed text: counts what it has written so far in this step. */
const counter = (id: string) => (text: string) => {
  const p = progress.get(id);
  if (p) progress.set(id, { ...p, chars: p.chars + text.length, updatedAt: new Date() });
};

function view(row: typeof threePages.$inferSelect): ThreePage {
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
    engine: row.engine,
    renderUrl: row.renderKey ? publicUrl(row.renderKey) : null,
    thumbUrl: row.thumbKey ? publicUrl(row.thumbKey) : null,
    thumbComing: thumbs.queued.has(row.id),
    modelUrl: row.engine === "blender" && row.status === "ready" ? publicUrl(modelKey(row.id)) : null,
    progress: row.status === "pending" && !stale ? withAges(progress.get(row.id)) : null,
    share: { mode: row.shareMode, path: row.shareMode !== "off" && row.shareToken ? `/s/3d/${row.shareToken}` : null },
  };
}

const uuid = z.string().uuid();

async function own(user: User, id: string) {
  if (!uuid.safeParse(id).success) return null;
  const [row] = await db().select().from(threePages).where(and(eq(threePages.id, id), eq(threePages.userId, user.id)));
  return row ?? null;
}

export async function listThreePages(user: User): Promise<ThreePage[]> {
  const rows = await db().select().from(threePages).where(eq(threePages.userId, user.id)).orderBy(desc(threePages.createdAt));
  // Pages made before thumbnails existed (or while the server restarted) get theirs now, one at a time.
  for (const r of rows) if (r.status === "ready" && !r.thumbKey) queueThumb(r.id);
  return rows.map(view);
}

export async function getThreePage(user: User, id: string): Promise<ThreePage | null> {
  const row = await own(user, id);
  return row ? view(row) : null;
}

/** The page's HTML as Claude wrote it (without the import map), when it's finished. */
export async function threePageHtml(user: User, id: string): Promise<string | null> {
  const row = await own(user, id);
  return row ? rowHtml(row) : null;
}

/** A page row's HTML when it's finished (for its owner, or for its share link). */
export async function rowHtml(row: typeof threePages.$inferSelect): Promise<string | null> {
  if (row.status !== "ready") return null;
  if (row.engine === "blender") {
    // Rebuilt from the stored model on every view, so viewer fixes reach models made before them.
    try {
      const [glb, render] = await Promise.all([readObject(modelKey(row.id)), row.renderKey ? readObject(row.renderKey).catch(() => null) : null]);
      return modelViewerHtml(glb, row.title ?? "Blender model", await skyFromRender(render));
    } catch {
      return row.html;
    }
  }
  return row.html;
}

/** Writes the page in the background and stores the result (or why it failed). */
function write(id: string, job: () => Promise<string>) {
  setStep(id, "Starting");
  void job()
    .finally(() => progress.delete(id))
    .then(async (html) => {
      await db().update(threePages).set({ html, title: pageTitle(html), status: "ready", error: null, updatedAt: new Date() }).where(eq(threePages.id, id));
      queueThumb(id);
      void notifyPage("three", id);
    })
    .catch(async (e: unknown) => {
      await db()
        .update(threePages)
        .set({ status: "failed", error: (e instanceof Error ? e.message : String(e)).slice(0, 500), updatedAt: new Date() })
        .where(eq(threePages.id, id));
      await notifyPage("three", id);
    })
    .catch((e: unknown) => console.error("[three] couldn't save page", id, e));
}

/** Fast or Best for this one page or video; left out, Gen's saved setting decides (lib/claude-quality). */
const quality = z.enum(["fast", "best"]).optional();
/** Fix rounds after the first version: Gen runs the page and Claude fixes what it sees, up to this many times. */
export const MAX_ROUNDS = 5;
const rounds = z.number().int().min(0).max(MAX_ROUNDS).optional();
/** Versions written side by side for a new page; a judge picks the best before any fix rounds. */
export const MAX_VARIANTS = 3;

const promptInput = z.object({
  prompt: z.string().trim().min(1, "Describe the 3D page").max(4000, "That's too long (4000 characters max)"),
  quality,
  rounds,
  variants: z.number().int().min(1).max(MAX_VARIANTS).optional(),
  /** "panorama": a 360° world you look around in from inside; otherwise a scene you orbit. */
  kind: z.enum(["scene", "panorama"]).optional(),
});

const NO_CHANGES = "NO CHANGES";

/**
 * Several writers, then a judge: each writer gets the same request with a nudge toward its own
 * visual approach, Gen runs every version that came back, and one more Claude call looks at their
 * screenshots and errors and picks one. With one version (or if running or judging fails) that's
 * the page. Writers that fail are left out; the page fails only if none wrote a page.
 */
async function bestOf(id: string, prompt: string, n: number, q: "fast" | "best" | undefined, kind: PageKind = "scene"): Promise<string> {
  setStep(id, n === 1 ? "Claude is writing the page" : `Claude is writing ${n} versions side by side`);
  let done = 0;
  const nudge = (i: number) =>
    n === 1 ? "" : `\n\n(Version ${i + 1} of ${n}: ${["take the most natural approach", "take a clearly different visual approach: other composition, palette and camera", "take a bold, unexpected but fitting approach"][i] ?? ""}.)`;
  const written = await Promise.allSettled(
    Array.from({ length: n }, (_, i) =>
      runClaude({ prompt: prompt + nudge(i), systemPrompt: interactiveSystem(kind), maxTurns: 1, effort: "medium", quality: q, onTextDelta: counter(id) }).finally(() => {
        done++;
        if (n > 1 && done < n) {
          const p = progress.get(id);
          if (p) progress.set(id, { ...p, step: `Claude is writing ${n} versions side by side (${done} of ${n} done)`, updatedAt: new Date() });
        }
      }),
    ),
  );
  const pages = written.flatMap((w) => (w.status === "fulfilled" ? [extractHtml(w.value.text)] : [])).filter((h): h is string => Boolean(h));
  if (!pages.length) {
    const failed = written.find((w) => w.status === "rejected");
    throw failed?.status === "rejected" && failed.reason instanceof Error ? failed.reason : new Error("Claude didn't write an HTML page. Try again or reword the prompt.");
  }
  if (pages.length === 1) return pages[0];
  try {
    // One at a time: each runs WebGL in software on the server's CPU.
    const checks = [];
    for (const [i, page] of pages.entries()) {
      setStep(id, `Running version ${i + 1} of ${pages.length} to compare them`);
      checks.push(await inspectThreePage(withThreeImports(page), { at: [3000] }));
    }
    setStep(id, `A judge is picking the best of ${pages.length} versions`);
    const { text } = await runClaude({
      prompt: [
        `The request: ${prompt}`,
        `Here are ${pages.length} versions of this interactive 3D page, as screenshots taken 3 s after loading, in order (version 1 first).`,
        ...checks.map((c, i) => `Version ${i + 1}: ${c.errors.length ? `reported ${c.errors.join("; ")}` : "no errors"}.`),
        "Pick the one that works, best matches the request and looks most polished. Reply with just its number.",
      ].join("\n"),
      images: checks.flatMap((c) => c.shots.map((data) => ({ data, contentType: "image/jpeg" }))),
      systemPrompt: "You judge versions of a three.js page for a design studio. You reply with one number only.",
      maxTurns: 1,
      effort: "low",
    });
    const pick = Number(text.match(/\d+/)?.[0]) - 1;
    return pages[pick >= 0 && pick < pages.length ? pick : 0];
  } catch (e) {
    console.error("[three] couldn't compare the versions; keeping the first", e);
    return pages[0];
  }
}

/**
 * Fix rounds: each one runs the page in a headless browser for a few seconds and gives Claude its
 * errors and two screenshots, plus what the page is for; Claude sends fixes in the edit format, or
 * says it's fine (then the rounds stop early). A round that can't run or whose fixes don't apply
 * keeps the page as it was and ends the rounds; the page itself never fails because of a round.
 */
async function fixRounds(id: string, html: string, goal: string, n: number, q: "fast" | "best" | undefined): Promise<string> {
  let page = html;
  for (let round = 1; round <= n; round++) {
    setStep(id, `Fix round ${round} of ${n}: running the page`);
    let check;
    try {
      check = await inspectThreePage(withThreeImports(page));
    } catch (e) {
      console.error("[three] couldn't run the page for a fix round", id, e);
      break;
    }
    setStep(id, `Fix round ${round} of ${n}: Claude is fixing what it saw${check.errors.length ? ` (${check.errors.length} problem${check.errors.length === 1 ? "" : "s"} reported)` : ""}`);
    const { text } = await runClaude({
      onTextDelta: counter(id),
      prompt: [
        `Fix round ${round} of ${n}. The page is for: ${goal}`,
        check.errors.length ? `When Gen ran it (1280x720, no network), it reported:\n- ${check.errors.join("\n- ")}` : "When Gen ran it (1280x720, no network), it reported no errors or warnings.",
        "The images are screenshots taken 1.5 s and 4 s after it loaded (software WebGL, so a little slower than a person's computer).",
        "Fix every error, and anything that looks broken, empty, cut off, badly lit or framed, or not like what the page is for. Then make it closer to what it's for and more polished, keeping what already works.",
        `If nothing needs changing, reply with just ${NO_CHANGES}.`,
        `Current page:\n${page}`,
      ].join("\n\n"),
      images: check.shots.map((data) => ({ data, contentType: "image/jpeg" })),
      systemPrompt: [editRules("page"), EDIT_FORMAT].join("\n"),
      maxTurns: 1,
      effort: "medium",
      quality: q,
    });
    if (text.trim().toUpperCase().startsWith(NO_CHANGES)) break;
    try {
      page = applyEdits(page, text);
    } catch (e) {
      console.error("[three] a fix round's changes didn't apply", id, e);
      break;
    }
  }
  return page;
}

/** A new interactive 3D page from a prompt. Returns at once; the page is written in the background. */
export async function createThreePage(user: User, raw: unknown): Promise<ThreePage> {
  const parsed = promptInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const { prompt } = parsed.data;
  const kind = parsed.data.kind ?? "scene";
  const [row] = await db().insert(threePages).values({ userId: user.id, prompt, engine: kind === "panorama" ? "panorama" : "three" }).returning();
  write(row.id, async () => {
    const html = await bestOf(row.id, prompt, parsed.data.variants ?? 1, parsed.data.quality, kind);
    const goal = kind === "panorama" ? `a 360° panorama you look around in from inside: ${prompt}` : prompt;
    return fixRounds(row.id, html, goal, parsed.data.rounds ?? 0, parsed.data.quality);
  });
  return view(row);
}

const modelKey = (id: string) => `three/${id}/model.glb`;
const renderKey = (id: string) => `three/${id}/render.png`;
const thumbKey = (id: string) => `three/${id}/thumb.webp`;

// Thumbnails are made one at a time (each runs the page in Chromium). On globalThis like progress, so
// the list page and the API route share one queue; a page that failed isn't tried again until a restart.
const tg = globalThis as typeof globalThis & { __threeThumbs?: { queued: Set<string>; failed: Set<string>; chain: Promise<void> } };
const thumbs = (tg.__threeThumbs ??= { queued: new Set(), failed: new Set(), chain: Promise.resolve() });

function queueThumb(id: string) {
  if (thumbs.queued.has(id) || thumbs.failed.has(id)) return;
  thumbs.queued.add(id);
  thumbs.chain = thumbs.chain
    .then(() => makeThumb(id))
    .catch(() => void thumbs.failed.add(id))
    .finally(() => void thumbs.queued.delete(id));
}

/** A 640×360 WebP still: a three.js page's screenshot after 3 s, or a Blender model's render. */
async function makeThumb(id: string) {
  const [row] = await db().select().from(threePages).where(eq(threePages.id, id));
  if (!row || row.status !== "ready" || row.thumbKey) return;
  let still: Buffer | undefined;
  if (row.engine === "blender") still = row.renderKey ? await readObject(row.renderKey) : undefined;
  else if (row.html) still = (await inspectThreePage(withThreeImports(row.html), { width: 1280, height: 720, at: [3000], png: true })).shots[0];
  if (!still) throw new Error("No still for this page");
  const webp = await sharp(still).resize(640, 360, { fit: "cover" }).webp({ quality: 80 }).toBuffer();
  await putObject(thumbKey(id), webp, "image/webp");
  await db().update(threePages).set({ thumbKey: thumbKey(id) }).where(eq(threePages.id, id));
}

/** The last error line of a Blender traceback, for a failed model's message. */
const lastLine = (e: string | null) => (e ?? "").trim().split("\n").filter(Boolean).pop()?.slice(0, 300) ?? "unknown error";

const blenderInput = z
  .object({
    prompt: z.string().trim().max(4000, "That's too long (4000 characters max)").default(""),
    quality,
    rounds,
    /** An uploaded or library image to build from: Claude sees it when writing and in every fix round. */
    photoId: z.string().uuid().optional(),
  })
  .refine((v) => v.prompt || v.photoId, { message: "Describe the model or add a photo" });

/** A photo for Claude to build from: any stored PNG, JPEG or WebP image, made small enough for Claude to read. */
async function blenderPhoto(assetId: string): Promise<Buffer> {
  const [a] = await db().select().from(schema.assets).where(eq(schema.assets.id, assetId));
  if (!a || a.type !== "image" || !["image/png", "image/jpeg", "image/webp"].includes(a.contentType)) throw new InputError("That photo can't be used: add a PNG, JPEG or WebP image");
  return sharp(await readObject(a.storageKey)).rotate().resize(1568, 1568, { fit: "inside", withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
}

/**
 * A Blender model from a prompt. Claude writes a Blender script; the blender service runs it,
 * renders a preview and exports a GLB. If the script fails, Claude gets the error and tries again
 * (twice). Each fix round Claude looks at the render and improves the script (a round whose script
 * fails keeps the last good one). Then a final, sharper render. Returns at once; made in the background.
 */
export async function createBlenderModel(user: User, raw: unknown): Promise<ThreePage> {
  if (!process.env.BLENDER_URL) throw new InputError("Blender isn't set up on this server.");
  const parsed = blenderInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const photo = parsed.data.photoId ? await blenderPhoto(parsed.data.photoId) : null;
  const prompt = parsed.data.prompt || "The building in the photo";
  const first = photo
    ? `Build what's in the photo (the image) in Blender as closely as you can: its shapes and proportions, materials and colours, surroundings, lighting and time of day, and put the camera where the photo was taken from.${parsed.data.prompt ? `\n\nNotes: ${parsed.data.prompt}` : ""}`
    : `Build this in Blender: ${prompt}`;
  const [row] = await db().insert(threePages).values({ userId: user.id, prompt: photo ? `From a photo${parsed.data.prompt ? `: ${parsed.data.prompt}` : ""}` : prompt, engine: "blender" }).returning();
  write(row.id, () => blenderJob(row.id, photo ? `what's in the reference photo${parsed.data.prompt ? ` (${parsed.data.prompt})` : ""}` : prompt, first, parsed.data.rounds ?? 0, parsed.data.quality, photo));
  return view(row);
}

/**
 * Makes a Blender model: Claude writes the script from `first`, the blender service runs it, renders
 * a preview and exports a GLB. If the script fails, Claude gets the error and tries again (twice).
 * Each fix round Claude looks at the render and improves the script (a round whose script fails
 * keeps the last good one). Then a final, sharper render. Returns the model viewer page.
 */
async function blenderJob(id: string, goal: string, first: string, n: number, q: "fast" | "best" | undefined, photo: Buffer | null = null): Promise<string> {
  const ref = photo ? [{ data: photo, contentType: "image/webp" }] : [];
  const ask = async (text: string) =>
    extractPython(
      (await runClaude({ onTextDelta: counter(id), prompt: text, images: ref, systemPrompt: BLENDER_SYSTEM, maxTurns: 1, effort: "medium", quality: q })).text,
    );
  const stats = (r: BlenderRun) => `${r.objects} objects, ${r.triangles.toLocaleString("en")} triangles, ${r.seconds} s in Blender`;

  setStep(id, "Claude is writing the Blender script");
  let script = await ask(first);
  setStep(id, "Blender is building and rendering it");
  let run = await runBlender(script);
  for (let attempt = 1; !run.ok && attempt <= 2; attempt++) {
    setStep(id, `Claude is fixing a Blender error (try ${attempt} of 2)`);
    script = await ask(`The model is for: ${goal}\n\nWhen Blender ran your script it failed:\n${run.error}\n\nFix it and reply with the whole corrected script.\n\nScript:\n${script}`);
    setStep(id, "Blender is building and rendering it");
    run = await runBlender(script);
  }
  if (!run.ok) throw new Error(`Blender couldn't run the script: ${lastLine(run.error)}`);

  for (let round = 1; round <= n && run.render; round++) {
    setStep(id, `Fix round ${round} of ${n}: Claude is looking at the render`);
    const reply = (
      await runClaude({
        onTextDelta: counter(id),
        prompt: [
          `Fix round ${round} of ${n}. The model is for: ${goal}`,
          photo
            ? `The first image is the reference photo; the second is Gen's Cycles render of your script (${stats(run)}). Make the model match the photo more closely: shapes, proportions, materials, colours, surroundings, light and camera angle.`
            : `The image is Gen's Cycles render of your script (${stats(run)}).`,
          "Fix anything that looks wrong, missing, floating, intersecting, badly proportioned, badly lit or framed, or not like what it's for. Then make it closer to the request and more polished, keeping what already works. Reply with the whole new script.",
          `If nothing needs changing, reply with just ${NO_CHANGES}.`,
          `Current script:\n${script}`,
        ].join("\n\n"),
        images: [...ref, { data: run.render, contentType: "image/png" }],
        systemPrompt: BLENDER_SYSTEM,
        maxTurns: 1,
        effort: "medium",
        quality: q,
      })
    ).text;
    if (reply.trim().toUpperCase().startsWith(NO_CHANGES)) break;
    let next: string;
    try {
      next = extractPython(reply);
    } catch {
      break;
    }
    setStep(id, `Fix round ${round} of ${n}: Blender is building and rendering it`);
    const tried = await runBlender(next);
    if (!tried.ok) {
      console.error("[three] a Blender fix round's script failed; keeping the last good one", id, lastLine(tried.error));
      break;
    }
    script = next;
    run = tried;
  }

  setStep(id, "Blender is rendering the final still");
  const final = await runBlender(script, { width: 1600, height: 900, samples: 64 }).catch(() => null);
  const best = final?.ok && final.glb ? final : run;
  if (!best.glb) throw new Error("Blender made no model");
  await putObject(modelKey(id), best.glb, "model/gltf-binary");
  if (best.render) await putObject(renderKey(id), best.render, "image/png");
  await db()
    .update(threePages)
    .set({ source: script, renderKey: best.render ? renderKey(id) : null })
    .where(eq(threePages.id, id));
  return modelViewerHtml(best.glb, scriptTitle(script, goal), await skyFromRender(best.render));
}

const changeInput = z.object({ instruction: z.string().trim().min(1, "Describe the change").max(2000, "That's too long (2000 characters max)"), rounds });

/** A new page made from a finished one with a change. The original stays as it is. */
export async function changeThreePage(user: User, id: string, raw: unknown): Promise<ThreePage> {
  const parsed = changeInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const src = await own(user, id);
  if (!src) throw new InputError("3D page not found");
  if (src.status !== "ready" || !src.html) throw new InputError("Wait until the page is finished before changing it.");
  const { instruction } = parsed.data;
  const before = src.html;
  if (src.engine === "blender") {
    if (!src.source) throw new InputError("This model has no Blender script to change.");
    const [row] = await db()
      .insert(threePages)
      .values({ userId: user.id, parentId: src.id, privateTo: src.privateTo, prompt: instruction, title: src.title, engine: "blender" })
      .returning();
    const goal = `${src.prompt} — changed: ${instruction}`;
    write(row.id, () => blenderJob(row.id, goal, `Change this Blender model: ${instruction}\n\nIt was made for: ${src.prompt}\n\nReply with the whole new script.\n\nCurrent script:\n${src.source}`, parsed.data.rounds ?? 0, undefined));
    return view(row);
  }
  const [row] = await db()
    .insert(threePages)
    .values({ userId: user.id, parentId: src.id, privateTo: src.privateTo, prompt: instruction, title: src.title, engine: src.engine })
    .returning();
  write(row.id, async () => {
    setStep(row.id, "Claude is making the change");
    const { text } = await runClaude({
      onTextDelta: counter(row.id),
      prompt: `Change: ${instruction}\n\nCurrent page:\n${before}`,
      systemPrompt: [editRules("page"), EDIT_FORMAT].join("\n"),
      maxTurns: 1,
      effort: "medium",
    });
    return fixRounds(row.id, applyEdits(before, text), `${src.prompt} — changed: ${instruction}`, parsed.data.rounds ?? 0, undefined);
  });
  return view(row);
}

export async function deleteThreePage(user: User, id: string): Promise<void> {
  const row = await own(user, id);
  if (!row) throw new InputError("3D page not found");
  await db().delete(threePages).where(eq(threePages.id, row.id));
  await forgetNotifications([`three:${row.id}`]);
  if (row.engine === "blender") await Promise.all([deleteObject(modelKey(row.id)), row.renderKey ? deleteObject(row.renderKey) : null]).catch(() => {});
  if (row.thumbKey) await deleteObject(row.thumbKey).catch(() => {});
}

const videoInput = z.object({
  duration: z.number().int(),
  ratio: z.string(),
  resolution: z.string().default("720p"),
});

/** Records a finished page to a video with the 3D video model (free: nothing is written again). */
export async function makeThreePageVideo(user: User, id: string, raw: unknown) {
  const parsed = videoInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const src = await own(user, id);
  if (!src) throw new InputError("3D page not found");
  if (src.status !== "ready" || !src.html) throw new InputError("Wait until the page is finished before recording it.");
  const prompt = src.title ? `${src.title}: ${src.prompt}` : src.prompt;
  return createVideoGeneration(
    user,
    { modelId: "three-video", prompt: prompt.slice(0, 2000), generateAudio: false, ...parsed.data },
    { meta: { threePageId: src.id } },
  );
}

const newVideoInput = z.object({
  prompt: z.string().trim().min(1, "Describe the 3D video").max(2000, "That's too long (2000 characters max)"),
  duration: z.number().int(),
  ratio: z.string(),
  resolution: z.string().default("720p"),
  quality,
});

/** A 3D video straight from a prompt (3D video model), written Fast or Best. */
export async function createThreeVideo(user: User, raw: unknown) {
  const parsed = newVideoInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const { quality: q, ...rest } = parsed.data;
  return createVideoGeneration(user, { modelId: "three-video", generateAudio: false, ...rest }, { meta: q ? { quality: q } : {} });
}

const SHOT_SIZES = { "16:9": [1280, 720], "9:16": [720, 1280], "1:1": [1024, 1024], "4:3": [1200, 900] } as const;
const shotInput = z.object({
  seconds: z.number().min(0.5).max(30).default(3),
  ratio: z.enum(["16:9", "9:16", "1:1", "4:3"]).default("16:9"),
});

/**
 * A still of a finished 3D page: Gen runs it on the server (no network, software WebGL), waits the
 * given seconds, and saves a PNG to the library. Returns the image too, so the Assistant can see it.
 */
export async function screenshotThreePage(user: User, id: string, raw: unknown) {
  const parsed = shotInput.safeParse(raw ?? {});
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const row = await own(user, id);
  const html = row ? await rowHtml(row) : null;
  if (!row || !html) throw new InputError("That 3D page isn't ready yet (or doesn't exist)");
  const [width, height] = SHOT_SIZES[parsed.data.ratio];
  const check = await inspectThreePage(withThreeImports(html), { width, height, at: [Math.round(parsed.data.seconds * 1000)], png: true });
  const png = check.shots[0];
  if (!png) throw new Error("Gen couldn't take the screenshot");
  const asset = await createUpload(user, new File([new Uint8Array(png)], "3d-page.png", { type: "image/png" }), { private: Boolean(row.privateTo) });
  return { asset, png, width, height, errors: check.errors };
}
