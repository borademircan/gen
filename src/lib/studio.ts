import { and, desc, eq, inArray, isNull, notLike, or } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { Generation, User } from "@/db/schema";
import { reserveAndCreateGeneration } from "@/lib/budget";
import { enqueueOrRelease, InputError } from "@/lib/generations";
import { publicUrl } from "@/lib/storage";
import { emptyTimeline, timelineSchema, totalLength, type Timeline } from "@/lib/studio-timeline";

// Studio projects: a timeline of library clips, images, color screens and title cards, saved as
// you edit and rendered to a video job by the worker (providers/studio). Projects are private to
// the person who made them; renders land in the shared library like any other video.

const { studioProjects, assets, generations, models } = schema;

export type StudioProject = { id: string; name: string; timeline: Timeline; updatedAt: string };

/** A library video or image that can go in a scene. */
export type MediaItem = { id: string; type: "video" | "image"; url: string; label: string; durationS: number | null; width: number | null; height: number | null };

function view(p: typeof studioProjects.$inferSelect): StudioProject {
  const parsed = timelineSchema.safeParse(p.timeline);
  return { id: p.id, name: p.name, timeline: parsed.success ? parsed.data : emptyTimeline(), updatedAt: p.updatedAt.toISOString() };
}

async function ownProject(user: User, id: string) {
  if (!z.string().uuid().safeParse(id).success) throw new InputError("Project not found");
  const [p] = await db()
    .select()
    .from(studioProjects)
    .where(and(eq(studioProjects.id, id), eq(studioProjects.userId, user.id)));
  if (!p) throw new InputError("Project not found");
  return p;
}

export async function listStudioProjects(user: User): Promise<StudioProject[]> {
  const rows = await db().select().from(studioProjects).where(eq(studioProjects.userId, user.id)).orderBy(desc(studioProjects.updatedAt));
  return rows.map(view);
}

export async function getStudioProject(user: User, id: string): Promise<StudioProject | null> {
  try {
    return view(await ownProject(user, id));
  } catch {
    return null;
  }
}

export async function createStudioProject(user: User, name?: string): Promise<StudioProject> {
  const [p] = await db()
    .insert(studioProjects)
    .values({ userId: user.id, name: name?.trim().slice(0, 80) || "Untitled video", timeline: emptyTimeline() })
    .returning();
  return view(p);
}

const saveInput = z.object({ name: z.string().trim().min(1, "Give the video a name").max(80).optional(), timeline: z.unknown().optional() });

export async function saveStudioProject(user: User, id: string, raw: unknown): Promise<StudioProject> {
  await ownProject(user, id);
  const parsed = saveInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  let timeline: Timeline | undefined;
  if (parsed.data.timeline !== undefined) {
    const t = timelineSchema.safeParse(parsed.data.timeline);
    if (!t.success) throw new InputError(t.error.issues[0]?.message ?? "Invalid timeline");
    timeline = t.data;
  }
  const [p] = await db()
    .update(studioProjects)
    .set({ ...(parsed.data.name ? { name: parsed.data.name } : {}), ...(timeline ? { timeline } : {}), updatedAt: new Date() })
    .where(eq(studioProjects.id, id))
    .returning();
  return view(p);
}

export async function deleteStudioProject(user: User, id: string): Promise<void> {
  await ownProject(user, id);
  await db().delete(studioProjects).where(eq(studioProjects.id, id));
}

/** Library videos and images to put in scenes: finished results and uploads, newest first. */
export async function studioMedia(limit = 120): Promise<MediaItem[]> {
  const rows = await db()
    .select({ a: assets, inputs: generations.inputs, modelName: models.name })
    .from(assets)
    .leftJoin(generations, eq(generations.id, assets.generationId))
    .leftJoin(models, eq(models.id, generations.modelId))
    .where(
      and(
        inArray(assets.type, ["video", "image"]),
        notLike(assets.storageKey, "masks/%"),
        or(isNull(assets.generationId), eq(generations.status, "succeeded")),
      ),
    )
    .orderBy(desc(assets.createdAt))
    .limit(limit);
  return rows.map(({ a, inputs, modelName }) => {
    const text = typeof inputs?.prompt === "string" ? inputs.prompt.trim() : "";
    return {
      id: a.id,
      type: a.type as "video" | "image",
      url: publicUrl(a.storageKey),
      label: (text || modelName || "Upload").slice(0, 60),
      durationS: a.durationS,
      width: a.width,
      height: a.height,
    };
  });
}

/** Checks every clip and image is still in the library and is the right kind. */
async function checkMedia(t: Timeline) {
  const wanted = t.scenes.flatMap((s, i) => ("assetId" in s ? [{ i, id: s.assetId, type: s.type }] : []));
  if (!wanted.length) return;
  const rows = await db()
    .select({ id: assets.id, type: assets.type })
    .from(assets)
    .where(inArray(assets.id, [...new Set(wanted.map((w) => w.id))]));
  for (const w of wanted) {
    const r = rows.find((x) => x.id === w.id);
    if (!r) throw new InputError(`Scene ${w.i + 1}'s ${w.type} is no longer in the library. Replace it or remove the scene.`);
    if (r.type !== w.type) throw new InputError(`Scene ${w.i + 1} expects a ${w.type}`);
  }
}

async function startRender(user: User, projectId: string, name: string, t: Timeline, parentId?: string): Promise<Generation> {
  if (!t.scenes.length) throw new InputError("Add at least one scene before rendering");
  await checkMedia(t);
  const [model] = await db()
    .select()
    .from(models)
    .where(and(eq(models.id, "studio-render"), eq(models.enabled, true)));
  if (!model) throw new InputError("Studio isn't set up on this server yet (run the seed)");
  const gen = await reserveAndCreateGeneration({
    userId: user.id,
    model,
    kind: "video",
    inputs: { prompt: name, studioProjectId: projectId, timeline: t, duration: Math.round(totalLength(t)), resolution: t.resolution, ratio: t.ratio },
    estCostMicros: 0,
    parentId,
  });
  await enqueueOrRelease(gen);
  return gen;
}

/** Renders the project as last saved. */
export async function renderStudioProject(user: User, id: string): Promise<Generation> {
  const p = view(await ownProject(user, id));
  return startRender(user, p.id, p.name, p.timeline);
}

/** Rerun from the library: the same timeline as that render, not the project as it is now. */
export async function rerenderStudio(user: User, gen: Generation): Promise<Generation> {
  const t = timelineSchema.safeParse(gen.inputs.timeline);
  if (!t.success) throw new InputError("This render's timeline is damaged. Render it again from Studio.");
  return startRender(user, String(gen.inputs.studioProjectId ?? ""), String(gen.inputs.prompt ?? "Studio video"), t.data, gen.id);
}
