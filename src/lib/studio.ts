import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull, notLike, or } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { Generation, User } from "@/db/schema";
import { reserveAndCreateGeneration } from "@/lib/budget";
import { createVideoGeneration, enqueueOrRelease, InputError } from "@/lib/generations";
import { publicUrl } from "@/lib/storage";
import { emptyTimeline, MAX_SCENE_S, MAX_SCENES, timelineSchema, totalLength, type Scene, type Timeline } from "@/lib/studio-timeline";

// Studio projects: a timeline of library clips, images, color screens and title cards, saved as
// you edit and rendered to a video job by the worker (providers/studio). Projects are private to
// the person who made them; renders land in the shared library like any other video.

const { studioProjects, assets, generations, models } = schema;

export type StudioProject = { id: string; name: string; timeline: Timeline; updatedAt: string };

/** A library video or image that can go in a scene. */
export type MediaItem = {
  id: string;
  type: "video" | "image";
  url: string;
  label: string;
  durationS: number | null;
  width: number | null;
  height: number | null;
  /** Animations: their scenes (seconds into the video), each usable as a scene of its own. */
  scenes?: AnimationScene[];
};
export type AnimationScene = { title: string; start: number; end: number };

function animationScenes(inputs: Record<string, unknown> | null | undefined): AnimationScene[] | undefined {
  const raw = inputs?.scenes;
  if (!Array.isArray(raw)) return undefined;
  const list = raw.flatMap((x) => {
    const v = x as Partial<AnimationScene>;
    return typeof v?.title === "string" && typeof v.start === "number" && typeof v.end === "number" && v.end > v.start
      ? [{ title: v.title.slice(0, 80), start: v.start, end: v.end }]
      : [];
  });
  return list.length ? list : undefined;
}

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
  let p: typeof studioProjects.$inferSelect;
  try {
    p = await ownProject(user, id);
  } catch {
    return null;
  }
  const v = view(p);
  const resolved = await resolveGenerated(v.timeline);
  if (!resolved.changed) return v;
  await db().update(studioProjects).set({ timeline: resolved.timeline, updatedAt: new Date() }).where(eq(studioProjects.id, p.id));
  return { ...v, timeline: resolved.timeline };
}

/** Generated scenes whose job has finished become ordinary video scenes; the rest are reported. */
async function resolveGenerated(t: Timeline): Promise<{ timeline: Timeline; changed: boolean; pending: { i: number; failed: string | null }[] }> {
  const ids = t.scenes.flatMap((s) => (s.type === "gen" ? [s.generationId] : []));
  if (!ids.length) return { timeline: t, changed: false, pending: [] };
  const gens = await db().select({ id: generations.id, status: generations.status, error: generations.error }).from(generations).where(inArray(generations.id, ids));
  const outs = await db()
    .select({ id: assets.id, generationId: assets.generationId, type: assets.type })
    .from(assets)
    .where(inArray(assets.generationId, ids));
  let changed = false;
  const pending: { i: number; failed: string | null }[] = [];
  const scenes = t.scenes.map((s, i): Scene => {
    if (s.type !== "gen") return s;
    const g = gens.find((x) => x.id === s.generationId);
    const out = outs.find((o) => o.generationId === s.generationId && o.type === "video");
    if (g?.status === "succeeded" && out) {
      changed = true;
      return { id: s.id, type: "video", name: s.name, d: s.d, assetId: out.id, inS: 0, ...(s.prompt ? { prompt: s.prompt } : {}) };
    }
    pending.push({ i, failed: !g ? "The job is gone" : g.status === "failed" ? (g.error ?? "It failed") : null });
    return s;
  });
  return { timeline: { ...t, scenes }, changed, pending };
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
        // Items in someone's private library stay out (uploads have no generation, so null here).
        isNull(generations.privateTo),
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
      label: (text || modelName || (a.storageKey.startsWith("stock/pexels-") ? `Pexels ${a.type === "video" ? "video" : "photo"}` : "Upload")).slice(0, 60),
      durationS: a.durationS,
      width: a.width,
      height: a.height,
      ...(a.type === "video" ? { scenes: animationScenes(inputs) } : {}),
    };
  });
}

/** Checks every clip and image is still in the library and is the right kind. */
async function checkMedia(t: Timeline) {
  const wanted = t.scenes.flatMap((s, i) => (s.type === "video" || s.type === "image" ? [{ i, id: s.assetId, type: s.type }] : []));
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

async function startRender(user: User, projectId: string, name: string, timeline: Timeline, parentId?: string): Promise<Generation> {
  if (!timeline.scenes.length) throw new InputError("Add at least one scene before rendering");
  const { timeline: t, pending } = await resolveGenerated(timeline);
  if (pending.length) {
    const p = pending[0];
    throw new InputError(
      p.failed ? `Scene ${p.i + 1} couldn't be generated (${p.failed}). Remove it or generate it again.` : `Scene ${p.i + 1} is still being generated. Render once it's done.`,
    );
  }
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

// ---------- Generated scenes between two scenes ----------

const animateInput = z.object({
  /** The image scene to animate: the clip starts on its image and takes its place. */
  index: z.number().int().min(0),
  modelId: z.string().min(1),
  prompt: z.string().trim().min(1, "Describe what happens in the shot").max(2000),
  duration: z.number().int().min(1).max(MAX_SCENE_S),
  resolution: z.string().nullish(),
  generateAudio: z.boolean().default(false),
});

/**
 * Storyboard: turns an image scene into a clip that starts on that image. The scene waits in the
 * timeline as a generated scene (same place, same transitions) until the clip is ready.
 */
export async function animateScene(user: User, id: string, raw: unknown): Promise<{ project: StudioProject; generation: Generation }> {
  const parsed = animateInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const { index, modelId, prompt, duration, generateAudio } = parsed.data;
  const p = view(await ownProject(user, id));
  const t = p.timeline;
  const scene = t.scenes[index];
  if (!scene || scene.type !== "image") throw new InputError("Only an image scene can be animated");
  await checkMedia({ ...t, scenes: [scene], transitions: [] });

  const [video] = await db().select().from(models).where(eq(models.id, modelId));
  if (!video || video.kind !== "video" || !video.capabilities.supportsStartImage) throw new InputError("Pick a video model that can start on an image");
  const caps = video.capabilities;
  const resolution = caps.resolutions
    ? (parsed.data.resolution && caps.resolutions.includes(parsed.data.resolution) ? parsed.data.resolution : caps.resolutions.includes(t.resolution) ? t.resolution : caps.resolutions[0])
    : null;
  const ratio = caps.startImageForcesRatio ? null : caps.ratios?.includes(t.ratio) ? t.ratio : (caps.ratios?.[0] ?? null);

  const generation = await createVideoGeneration(
    user,
    { modelId, prompt, duration, resolution, ratio, generateAudio, startAssetId: scene.assetId },
    { meta: { studioBridgeOf: p.id } },
  );
  const scenes = t.scenes.map((s, i): Scene => (i === index ? { id: s.id, type: "gen", name: s.name, d: duration, prompt, generationId: generation.id, startAssetId: scene.assetId } : s));
  const timeline = timelineSchema.parse({ ...t, scenes });
  const [row] = await db().update(studioProjects).set({ timeline, updatedAt: new Date() }).where(eq(studioProjects.id, p.id)).returning();
  return { project: view(row), generation };
}

const bridgeInput = z.object({
  /** The scene the new one goes after (it goes between this one and the next). */
  after: z.number().int().min(0),
  modelId: z.string().min(1),
  prompt: z.string().trim().min(1, "Describe what happens in the new scene").max(2000),
  duration: z.number().int().min(1).max(MAX_SCENE_S),
  resolution: z.string().nullish(),
  generateAudio: z.boolean().default(false),
});

/**
 * Generates a scene between scene `after` and the next one: a free job draws the last frame of the
 * first and the first frame of the second (as they render), then a video model makes a clip that
 * starts and ends on those frames. The new scene waits in the timeline until the clip is ready.
 */
export async function createBridgeScene(user: User, id: string, raw: unknown): Promise<{ project: StudioProject; generation: Generation }> {
  const parsed = bridgeInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const { after, modelId, prompt, duration, generateAudio } = parsed.data;
  const p = view(await ownProject(user, id));
  const t = p.timeline;
  const before = t.scenes[after];
  const next = t.scenes[after + 1];
  if (!before || !next) throw new InputError("Pick two neighbouring scenes");
  if (before.type === "gen" || next.type === "gen") throw new InputError("Wait for the generated scene next to it to finish first");
  if (t.scenes.length >= MAX_SCENES) throw new InputError(`A video can have at most ${MAX_SCENES} scenes`);
  await checkMedia({ ...t, scenes: [before, next], transitions: [t.transitions[after]] });

  const [frameModel] = await db()
    .select()
    .from(models)
    .where(and(eq(models.id, "studio-frames"), eq(models.enabled, true)));
  const [video] = await db().select().from(models).where(eq(models.id, modelId));
  if (!frameModel) throw new InputError("Studio isn't set up on this server yet (run the seed)");
  if (!video || video.kind !== "video" || !video.capabilities.supportsEndImage) throw new InputError("Pick a video model that can end on a given frame");
  const caps = video.capabilities;
  const resolution = caps.resolutions
    ? (parsed.data.resolution && caps.resolutions.includes(parsed.data.resolution) ? parsed.data.resolution : caps.resolutions.includes(t.resolution) ? t.resolution : caps.resolutions[0])
    : null;
  // The frames set the clip's shape; models that still ask for a ratio get the project's when they have it.
  const ratio = caps.startImageForcesRatio ? null : caps.ratios?.includes(t.ratio) ? t.ratio : (caps.ratios?.[0] ?? null);

  const frames = await reserveAndCreateGeneration({
    userId: user.id,
    model: frameModel,
    kind: "image",
    inputs: { prompt: `Frames between "${before.name}" and "${next.name}"`, numImages: 2, studioBridgeOf: p.id, frames: { ratio: t.ratio, resolution: t.resolution, before, after: next } },
    estCostMicros: 0,
  });
  const fail = "The frames from the scenes around it couldn't be drawn, so the clip wasn't made";
  let generation: Generation;
  try {
    generation = await createVideoGeneration(
      user,
      { modelId, prompt, duration, resolution, ratio, generateAudio },
      {
        parentId: frames.id,
        meta: { studioBridgeOf: p.id },
        startFrom: { sourceGenerationId: frames.id, outputIndex: 0, failMessage: fail },
        endFrom: { sourceGenerationId: frames.id, outputIndex: 1, failMessage: fail },
      },
    );
  } catch (e) {
    await db().update(generations).set({ status: "failed", error: "Not used: the clip couldn't be started", completedAt: new Date() }).where(eq(generations.id, frames.id));
    throw e;
  }
  await enqueueOrRelease(frames);

  // The new scene cuts straight in and out: it starts on the last frame before it and ends on the first frame after it.
  const scene: Scene = { id: randomUUID().slice(0, 13), type: "gen", name: prompt.slice(0, 80), d: duration, generationId: generation.id };
  const scenes = [...t.scenes.slice(0, after + 1), scene, ...t.scenes.slice(after + 1)];
  const transitions = [...t.transitions.slice(0, after), { name: "Cut" as const, d: 0 }, { name: "Cut" as const, d: 0 }, ...t.transitions.slice(after + 1)];
  const timeline = timelineSchema.parse({ ...t, scenes, transitions });
  const [row] = await db().update(studioProjects).set({ timeline, updatedAt: new Date() }).where(eq(studioProjects.id, p.id)).returning();
  return { project: view(row), generation };
}
