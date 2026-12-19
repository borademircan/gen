import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { applyEdits, EDIT_FORMAT, extractHtml } from "@/lib/animation/source";
import { runClaude } from "@/lib/claude-cli";
import { createVideoGeneration, InputError } from "@/lib/generations";
import { editRules, interactiveSystem, pageTitle } from "@/lib/three/page";

// 3D pages: Claude writes an interactive three.js page from a prompt (on your Claude plan, so free).
// It's written here in the app, in the background: the page shows "writing" until it's done. A change
// makes a new page from the old one, so nothing is lost. A page can be recorded to a 3D video.

const { threePages } = schema;

/** A page still "writing" after this long was cut off (Gen restarted), so it's shown as failed. */
const STALE_MS = 15 * 60_000;

export type ThreePage = {
  id: string;
  parentId: string | null;
  prompt: string;
  title: string;
  status: "pending" | "ready" | "failed";
  error: string | null;
  createdAt: Date;
};

function view(row: typeof threePages.$inferSelect): ThreePage {
  const stale = row.status === "pending" && Date.now() - row.updatedAt.getTime() > STALE_MS;
  return {
    id: row.id,
    parentId: row.parentId,
    prompt: row.prompt,
    title: row.title || row.prompt.slice(0, 60),
    status: stale ? "failed" : row.status,
    error: stale ? "Gen restarted while this page was being written. Try again." : row.error,
    createdAt: row.createdAt,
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
  return rows.map(view);
}

export async function getThreePage(user: User, id: string): Promise<ThreePage | null> {
  const row = await own(user, id);
  return row ? view(row) : null;
}

/** The page's HTML as Claude wrote it (without the import map), when it's finished. */
export async function threePageHtml(user: User, id: string): Promise<string | null> {
  const row = await own(user, id);
  return row?.status === "ready" ? row.html : null;
}

/** Writes the page in the background and stores the result (or why it failed). */
function write(id: string, job: () => Promise<string>) {
  void job()
    .then((html) => db().update(threePages).set({ html, title: pageTitle(html), status: "ready", error: null, updatedAt: new Date() }).where(eq(threePages.id, id)))
    .catch((e: unknown) =>
      db()
        .update(threePages)
        .set({ status: "failed", error: (e instanceof Error ? e.message : String(e)).slice(0, 500), updatedAt: new Date() })
        .where(eq(threePages.id, id)),
    )
    .catch((e: unknown) => console.error("[three] couldn't save page", id, e));
}

const quality = z.enum(["fast", "best"]).default("fast");

/** How hard Claude thinks before writing: Best takes longer and gets fiddly scenes right more often. */
export const effortFor = (q: "fast" | "best") => (q === "best" ? "high" : "medium");

const promptInput = z.object({
  prompt: z.string().trim().min(1, "Describe the 3D page").max(4000, "That's too long (4000 characters max)"),
  quality,
});

/** A new interactive 3D page from a prompt. Returns at once; the page is written in the background. */
export async function createThreePage(user: User, raw: unknown): Promise<ThreePage> {
  const parsed = promptInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const { prompt } = parsed.data;
  const [row] = await db().insert(threePages).values({ userId: user.id, prompt }).returning();
  write(row.id, async () => {
    const { text } = await runClaude({ prompt, systemPrompt: interactiveSystem(), maxTurns: 1, effort: effortFor(parsed.data.quality) });
    const html = extractHtml(text);
    if (!html) throw new Error("Claude didn't write an HTML page. Try again or reword the prompt.");
    return html;
  });
  return view(row);
}

const changeInput = z.object({ instruction: z.string().trim().min(1, "Describe the change").max(2000, "That's too long (2000 characters max)") });

/** A new page made from a finished one with a change. The original stays as it is. */
export async function changeThreePage(user: User, id: string, raw: unknown): Promise<ThreePage> {
  const parsed = changeInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const src = await own(user, id);
  if (!src) throw new InputError("3D page not found");
  if (src.status !== "ready" || !src.html) throw new InputError("Wait until the page is finished before changing it.");
  const { instruction } = parsed.data;
  const before = src.html;
  const [row] = await db()
    .insert(threePages)
    .values({ userId: user.id, parentId: src.id, prompt: instruction, title: src.title })
    .returning();
  write(row.id, async () => {
    const { text } = await runClaude({
      prompt: `Change: ${instruction}\n\nCurrent page:\n${before}`,
      systemPrompt: [editRules("page"), EDIT_FORMAT].join("\n"),
      maxTurns: 1,
      effort: "medium",
    });
    return applyEdits(before, text);
  });
  return view(row);
}

export async function deleteThreePage(user: User, id: string): Promise<void> {
  const row = await own(user, id);
  if (!row) throw new InputError("3D page not found");
  await db().delete(threePages).where(eq(threePages.id, row.id));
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
  return createVideoGeneration(user, { modelId: "three-video", generateAudio: false, ...rest }, { meta: { quality: q } });
}
