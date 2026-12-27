import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull, notLike, or } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { Generation, User } from "@/db/schema";
import { isDryRun, reserveAndCreateGeneration } from "@/lib/budget";
import { estimateSpeechSeconds } from "@/lib/audio";
import { effectCredit, effectFromKey } from "@/lib/effect-key";
import { importEffect } from "@/lib/effects";
import { createSpeechGeneration, createVideoGeneration, enqueueOrRelease, InputError } from "@/lib/generations";
import { publicUrl } from "@/lib/storage";
import { seenBy } from "@/lib/visible";
import { MICROS } from "@/lib/pricing";
import { secret } from "@/lib/secrets";
import { SUNO_SECONDS, type SunoMusic } from "@/lib/providers/suno";
import { emptyTimeline, IMAGE_EFFECTS, MAX_CAROUSEL_CLIPS, MIN_CAROUSEL_CLIP_S, modelRatio, sceneCuts, MAX_OVERLAYS, MAX_SCENE_S, MAX_SCENES, MAX_SOUNDS, MAX_TRACKS, outputSize, RATIOS, RESOLUTIONS, sceneStarts, SOUND_KINDS, soundLanes, TRANSITIONS, timelineSchema, totalLength, trackSchema, withoutTrack, type Overlay, type Scene, type Sound, type Timeline } from "@/lib/studio-timeline";
import { changeOverlay, writeOverlay } from "@/lib/studio-overlay";

// Studio projects: a timeline of library clips, images, color screens and title cards, saved as
// you edit and rendered to a video job by the worker (providers/studio). Projects are private to
// the person who made them; renders land in the shared library like any other video
// (a private project's start private).

const { studioProjects, assets, generations, models } = schema;

export type StudioProject = { id: string; name: string; timeline: Timeline; updatedAt: string; isPrivate: boolean };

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
/** A library audio track (an upload, a voice made from a script, or a sound effect) to use as a sound. `credit`: the line its licence asks to publish. */
export type SoundItem = { id: string; url: string; label: string; durationS: number | null; credit?: string | null };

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
  return { id: p.id, name: p.name, timeline: parsed.success ? parsed.data : emptyTimeline(), updatedAt: p.updatedAt.toISOString(), isPrivate: Boolean(p.privateTo) };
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

/** Saves a changed timeline. Inside a quote (a dry run) nothing is written: it only shows what would happen. */
async function writeTimeline(p: StudioProject, raw: Timeline): Promise<StudioProject> {
  const timeline = timelineSchema.parse(raw);
  if (isDryRun()) return { ...p, timeline };
  const [row] = await db().update(studioProjects).set({ timeline, updatedAt: new Date() }).where(eq(studioProjects.id, p.id)).returning();
  return view(row);
}

export async function listStudioProjects(user: User): Promise<StudioProject[]> {
  const rows = await db().select().from(studioProjects).where(eq(studioProjects.userId, user.id)).orderBy(desc(studioProjects.updatedAt));
  return rows.map(view);
}

/** What a Studio video's tile shows: its first scene (a picture, a frame of a clip, or a colour or title card). */
export type StudioCover =
  | { type: "image"; url: string }
  | { type: "video"; url: string; at: number }
  | { type: "color"; color: string; text?: string; textColor?: string };

/** Each project's cover, from its first scene. A clip still being made shows the still it starts from; missing media gives none. */
export async function studioCovers(user: User, projects: StudioProject[]): Promise<Record<string, StudioCover>> {
  const firstMedia = (sc: StudioProject["timeline"]["scenes"][number] | undefined) =>
    sc?.type === "video" || sc?.type === "image" ? sc.assetId : sc?.type === "gen" ? sc.startAssetId : undefined;
  const ids = [...new Set(projects.flatMap((p) => firstMedia(p.timeline.scenes[0]) ?? []))];
  const media = new Map((await studioMediaByIds(user, ids)).map((m) => [m.id, m]));
  const out: Record<string, StudioCover> = {};
  for (const p of projects) {
    const sc = p.timeline.scenes[0];
    if (!sc) continue;
    if (sc.type === "color") out[p.id] = { type: "color", color: sc.color };
    else if (sc.type === "text") out[p.id] = { type: "color", color: sc.color, text: sc.text, textColor: sc.textColor };
    else {
      const m = media.get(firstMedia(sc) ?? "");
      if (!m) continue;
      out[p.id] = m.type === "video" ? { type: "video", url: m.url, at: sc.type === "video" ? sc.inS : 0 } : { type: "image", url: m.url };
    }
  }
  return out;
}

/** The user's Studio videos among `ids`, newest edit first (for a project or folder view). */
export async function studioProjectsByIds(user: User, ids: string[]): Promise<StudioProject[]> {
  if (!ids.length) return [];
  const rows = await db()
    .select()
    .from(studioProjects)
    .where(and(eq(studioProjects.userId, user.id), inArray(studioProjects.id, ids)))
    .orderBy(desc(studioProjects.updatedAt));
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

type Pending = { what: string; failed: string | null };

/** Generated scenes and voices whose job has finished get their clip or track; the rest are reported. */
async function resolveGenerated(t: Timeline): Promise<{ timeline: Timeline; changed: boolean; pending: Pending[] }> {
  const ids = [...t.scenes.flatMap((s) => (s.type === "gen" ? [s.generationId] : [])), ...t.sounds.flatMap((s) => (!s.assetId && s.generationId ? [s.generationId] : []))];
  if (!ids.length) return { timeline: t, changed: false, pending: [] };
  const gens = await db().select({ id: generations.id, status: generations.status, error: generations.error }).from(generations).where(inArray(generations.id, ids));
  const outs = await db()
    .select({ id: assets.id, generationId: assets.generationId, type: assets.type, durationS: assets.durationS })
    .from(assets)
    .where(inArray(assets.generationId, ids));
  let changed = false;
  const pending: Pending[] = [];
  const failure = (g: (typeof gens)[number] | undefined) => (!g ? "The job is gone" : g.status === "failed" ? (g.error ?? "It failed") : null);
  const scenes = t.scenes.map((s, i): Scene => {
    if (s.type !== "gen") return s;
    const g = gens.find((x) => x.id === s.generationId);
    const out = outs.find((o) => o.generationId === s.generationId && o.type === "video");
    if (g?.status === "succeeded" && out) {
      changed = true;
      return { id: s.id, type: "video", name: s.name, d: s.d, assetId: out.id, inS: 0, ...(s.prompt ? { prompt: s.prompt } : {}), ...(s.levels ? { levels: s.levels } : {}) };
    }
    pending.push({ what: `Scene ${i + 1}`, failed: failure(g) });
    return s;
  });
  const sounds = t.sounds.map((s): Sound => {
    if (s.assetId || !s.generationId) return s;
    const g = gens.find((x) => x.id === s.generationId);
    const out = outs.find((o) => o.generationId === s.generationId && o.type === "audio");
    if (g?.status === "succeeded" && out) {
      changed = true;
      return { ...s, assetId: out.id, d: out.durationS ?? s.d };
    }
    pending.push({ what: `The voice-over “${s.name}”`, failed: failure(g) });
    return s;
  });
  return { timeline: { ...t, scenes, sounds }, changed, pending };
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
        isNull(assets.privateTo),
      ),
    )
    .orderBy(desc(assets.createdAt))
    .limit(limit);
  return rows.map(mediaItem);
}

type MediaRow = { a: typeof assets.$inferSelect; inputs: Record<string, unknown> | null; modelName: string | null };

function mediaItem({ a, inputs, modelName }: MediaRow): MediaItem {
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
}

/**
 * The given library videos and images, however old: the ones a project uses, which the newest-first
 * list above may not reach. Private items count only when they're in this person's own private library.
 */
export async function studioMediaByIds(user: User, ids: string[]): Promise<MediaItem[]> {
  if (!ids.length) return [];
  const rows = await db()
    .select({ a: assets, inputs: generations.inputs, modelName: models.name })
    .from(assets)
    .leftJoin(generations, eq(generations.id, assets.generationId))
    .leftJoin(models, eq(models.id, generations.modelId))
    .where(
      and(
        inArray(assets.id, ids),
        inArray(assets.type, ["video", "image"]),
        or(isNull(assets.generationId), eq(generations.status, "succeeded")),
        seenBy(generations.privateTo, user),
        seenBy(assets.privateTo, user),
      ),
    );
  return rows.map(mediaItem);
}

/** Library audio for sounds: uploads and voices made from a script, newest first (not voice samples). */
export async function studioAudio(limit = 80): Promise<SoundItem[]> {
  const rows = await db()
    .select({ a: assets, inputs: generations.inputs })
    .from(assets)
    .leftJoin(generations, eq(generations.id, assets.generationId))
    .where(and(eq(assets.type, "audio"), or(isNull(assets.generationId), eq(generations.status, "succeeded")), isNull(generations.privateTo), isNull(assets.privateTo)))
    .orderBy(desc(assets.createdAt))
    .limit(limit * 2);
  return rows
    .filter(({ inputs }) => inputs?.preview !== true)
    .slice(0, limit)
    .map(soundItem);
}

function soundItem({ a, inputs }: { a: typeof assets.$inferSelect; inputs: Record<string, unknown> | null }): SoundItem {
  const text = typeof inputs?.text === "string" ? inputs.text.trim() : "";
  const effect = effectFromKey(a.storageKey);
  if (effect) return { id: a.id, url: publicUrl(a.storageKey), label: effect.title, durationS: a.durationS, credit: effectCredit(effect) };
  return { id: a.id, url: publicUrl(a.storageKey), label: (text ? `Voice: ${text}` : a.storageKey.split("/").pop() || "Audio").slice(0, 60), durationS: a.durationS };
}

/** The given library audio, however old: the sounds a project uses (see studioMediaByIds). */
export async function studioAudioByIds(user: User, ids: string[]): Promise<SoundItem[]> {
  if (!ids.length) return [];
  const rows = await db()
    .select({ a: assets, inputs: generations.inputs })
    .from(assets)
    .leftJoin(generations, eq(generations.id, assets.generationId))
    .where(
      and(
        inArray(assets.id, ids),
        eq(assets.type, "audio"),
        or(isNull(assets.generationId), eq(generations.status, "succeeded")),
        seenBy(generations.privateTo, user),
        seenBy(assets.privateTo, user),
      ),
    );
  return rows.map(soundItem);
}

/** Checks every clip, image and sound is still in the library and is the right kind. */
async function checkMedia(t: Pick<Timeline, "scenes"> & { sounds?: Sound[] }) {
  const wanted = [
    ...t.scenes.flatMap((s, i) => (s.type === "video" || s.type === "image" ? [{ what: `Scene ${i + 1}'s ${s.type}`, id: s.assetId, type: s.type as string }] : [])),
    ...(t.sounds ?? []).flatMap((s) => (s.assetId ? [{ what: `The sound “${s.name}”`, id: s.assetId, type: "audio" }] : [])),
  ];
  if (!wanted.length) return;
  const rows = await db()
    .select({ id: assets.id, type: assets.type })
    .from(assets)
    .where(inArray(assets.id, [...new Set(wanted.map((w) => w.id))]));
  for (const w of wanted) {
    const r = rows.find((x) => x.id === w.id);
    if (!r) throw new InputError(`${w.what} is no longer in the library. Replace it or remove it.`);
    if (r.type !== w.type) throw new InputError(`${w.what} should be ${w.type === "audio" ? "audio" : `a ${w.type}`}`);
  }
}

/** `carousel`: one clip per scene (in order) instead of one video, for a video carousel. */
async function startRender(user: User, projectId: string, name: string, timeline: Timeline, parentId?: string, carousel = false): Promise<Generation> {
  if (!timeline.scenes.length) throw new InputError("Add at least one scene before rendering");
  if (carousel && timeline.scenes.length > MAX_CAROUSEL_CLIPS)
    throw new InputError(`A carousel takes up to ${MAX_CAROUSEL_CLIPS} clips, and this project has ${timeline.scenes.length} scenes. Join or remove some first.`);
  if (carousel) {
    const short = sceneCuts(timeline).findIndex((c) => c.d < MIN_CAROUSEL_CLIP_S - 0.01);
    if (short >= 0) throw new InputError(`Scene ${short + 1}'s clip would be under ${MIN_CAROUSEL_CLIP_S} seconds, and Instagram takes videos of ${MIN_CAROUSEL_CLIP_S} seconds or more. Make it longer (a transition next to it takes half of its length).`);
  }
  const { timeline: t, pending } = await resolveGenerated(timeline);
  if (pending.length) {
    const p = pending[0];
    throw new InputError(
      p.failed ? `${p.what} couldn't be generated (${p.failed}). Remove it or generate it again.` : `${p.what} is still being generated. Render once it's done.`,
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
    inputs: {
      prompt: carousel ? `${name} · ${t.scenes.length} scene clips` : name,
      studioProjectId: projectId,
      timeline: t,
      duration: Math.round(totalLength(t)),
      resolution: t.resolution,
      ratio: t.ratio,
      ...(carousel ? { carousel: true, clips: t.scenes.length } : {}),
    },
    estCostMicros: 0,
    parentId,
  });
  await enqueueOrRelease(gen);
  return gen;
}

/** Renders the project as last saved: one video, or with `carousel` one clip per scene. */
export async function renderStudioProject(user: User, id: string, opts: { carousel?: boolean } = {}): Promise<Generation> {
  const p = view(await ownProject(user, id));
  return startRender(user, p.id, p.name, p.timeline, undefined, Boolean(opts.carousel));
}

/** Rerun from the library: the same timeline as that render, not the project as it is now. */
export async function rerenderStudio(user: User, gen: Generation): Promise<Generation> {
  const t = timelineSchema.safeParse(gen.inputs.timeline);
  if (!t.success) throw new InputError("This render's timeline is damaged. Render it again from Studio.");
  const carousel = gen.inputs.carousel === true;
  const name = String(gen.inputs.prompt ?? "Studio video").replace(/ · \d+ scene clips$/, "");
  return startRender(user, String(gen.inputs.studioProjectId ?? ""), name, t.data, gen.id, carousel);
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
  await checkMedia({ scenes: [scene] });

  const [video] = await db().select().from(models).where(eq(models.id, modelId));
  if (!video || video.kind !== "video" || !video.capabilities.supportsStartImage) throw new InputError("Pick a video model that can start on an image");
  const caps = video.capabilities;
  const resolution = caps.resolutions
    ? (parsed.data.resolution && caps.resolutions.includes(parsed.data.resolution) ? parsed.data.resolution : caps.resolutions.includes(t.resolution) ? t.resolution : caps.resolutions[0])
    : null;
  const ratio = caps.startImageForcesRatio ? null : modelRatio(caps.ratios, t.ratio);

  const generation = await createVideoGeneration(
    user,
    { modelId, prompt, duration, resolution, ratio, generateAudio, startAssetId: scene.assetId },
    { meta: { studioBridgeOf: p.id } },
  );
  const scenes = t.scenes.map((s, i): Scene => (i === index ? { id: s.id, type: "gen", name: s.name, d: duration, prompt, generationId: generation.id, startAssetId: scene.assetId, ...(s.levels ? { levels: s.levels } : {}) } : s));
  return { project: await writeTimeline(p, { ...t, scenes }), generation };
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
  await checkMedia({ scenes: [before, next] });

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
  const ratio = caps.startImageForcesRatio ? null : modelRatio(caps.ratios, t.ratio);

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
  return { project: await writeTimeline(p, { ...t, scenes, transitions }), generation };
}

// ---------- Voice-overs made from a script ----------

const voiceInput = z.object({
  text: z.string().trim().min(1, "Write what the voice should say").max(5000),
  voiceModelId: z.string().min(1),
  voice: z.string().min(1).max(200),
  speed: z.number().min(0.5).max(2).default(1),
  /** Where it starts on the timeline, in seconds. */
  start: z.number().min(0).max(3600).default(0),
});

/** Speaks the script with the chosen voice and puts it on the project's sound track at `start`; it plays once made. */
export async function addVoiceSound(user: User, id: string, raw: unknown): Promise<{ project: StudioProject; generation: Generation }> {
  const parsed = voiceInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const { text, voiceModelId, voice, speed, start } = parsed.data;
  const p = view(await ownProject(user, id));
  if (p.timeline.sounds.length >= MAX_SOUNDS) throw new InputError(`A video can have at most ${MAX_SOUNDS} sounds`);
  const generation = await createSpeechGeneration(user, { text, voiceModelId, voice, speed }, { meta: { studioVoiceOf: p.id } });
  const sound: Sound = { id: randomUUID().slice(0, 13), kind: "voice", name: text.slice(0, 80), generationId: generation.id, start, inS: 0, d: estimateSpeechSeconds(text, speed), volume: 1, fadeIn: 0, fadeOut: 0 };
  return { project: await writeTimeline(p, { ...p.timeline, sounds: [...p.timeline.sounds, sound] }), generation };
}

// ---------- For the Assistant: what's in a project, and putting a library item in it ----------

/** A project as the Assistant reads it: scenes in order (index from 0), transitions and sounds. */
export async function studioProjectSummary(user: User, id: string) {
  // As the editor loads it: clips, voices and music that are done are filled in.
  const p = await getStudioProject(user, id);
  if (!p) throw new InputError("Project not found");
  const t = p.timeline;
  const starts = sceneStarts(t);
  const credits = new Map((await studioAudioByIds(user, t.sounds.flatMap((x) => (x.assetId ? [x.assetId] : [])))).map((x) => [x.id, x.credit]));
  return {
    id: p.id,
    name: p.name,
    ratio: t.ratio,
    resolution: t.resolution,
    lengthS: Math.round(totalLength(t) * 10) / 10,
    scenes: t.scenes.map((s, index) => ({
      index,
      startS: Math.round(starts[index] * 100) / 100,
      type: s.type,
      name: s.name,
      lengthS: s.d,
      ...(s.prompt ? { description: s.prompt } : {}),
      ...(s.type === "video" || s.type === "image" ? { assetId: s.assetId } : {}),
      ...(s.type === "text" ? { text: s.text } : {}),
      ...(s.type === "image" && s.effect ? { cameraMove: s.effect } : {}),
      ...(s.type === "video" ? { startInClipS: s.inS, clipVolume: s.volume ?? 1 } : {}),
      voiceLevel: s.levels?.voice ?? 1,
      musicLevel: s.levels?.music ?? 1,
      ...(s.type === "gen" ? { status: "being generated" } : {}),
    })),
    transitions: t.transitions.map((x, i) => `${i}→${i + 1}: ${x.name}${x.name === "Cut" ? "" : ` ${x.d}s`}`),
    // Sound tracks added to the project; sounds without a trackId are on their kind's own track.
    tracks: t.tracks,
    sounds: t.sounds.map((x, index) => ({ index, kind: x.kind, ...(x.trackId ? { trackId: x.trackId } : {}), name: x.name, startS: x.start, lengthS: x.d, startInTrackS: x.inS, volume: x.volume, fadeInS: x.fadeIn, fadeOutS: x.fadeOut, ready: Boolean(x.assetId), ...(x.assetId && credits.get(x.assetId) ? { credit: credits.get(x.assetId) } : {}) })),
    overlays: t.overlays.map((x, i) => ({ index: i, name: x.name, startS: x.start, lengthS: x.d, description: x.prompt })),
  };
}

const placeInput = z.object({
  mode: z.enum(["replace", "after", "end"]),
  index: z.number().int().min(0).optional(),
});
type Place = z.infer<typeof placeInput>;

/** Puts `scene` in place of scene `index` (keeping its place, name, length and description), after it, or at the end. */
function insertScene(t: Timeline, scene: Scene, { mode, index }: Place): Timeline {
  const d = structuredClone(t);
  if (mode === "end") {
    if (d.scenes.length >= MAX_SCENES) throw new InputError(`A video can have at most ${MAX_SCENES} scenes`);
    if (d.scenes.length) d.transitions.push({ name: "Crossfade", d: 0.8 });
    d.scenes.push(scene);
    return d;
  }
  if (index == null || !d.scenes[index]) throw new InputError(`There's no scene ${index ?? ""} (scenes are numbered from 0)`);
  if (mode === "replace") {
    const old = d.scenes[index];
    d.scenes[index] = { ...scene, id: old.id, name: old.name, d: old.d, ...(old.prompt && !scene.prompt ? { prompt: old.prompt } : {}), ...(old.levels ? { levels: old.levels } : {}) } as Scene;
  } else {
    if (d.scenes.length >= MAX_SCENES) throw new InputError(`A video can have at most ${MAX_SCENES} scenes`);
    d.scenes.splice(index + 1, 0, scene);
    d.transitions.splice(index, 0, { name: "Crossfade", d: 0.8 });
  }
  return d;
}

const sceneId = () => randomUUID().slice(0, 13);
const clampScene = (v: number) => Math.min(MAX_SCENE_S, Math.max(0.5, v));

function parsePlace(raw: unknown): Place {
  const p = placeInput.safeParse(raw);
  if (!p.success) throw new InputError(p.error.issues[0]?.message ?? "Invalid input");
  return p.data;
}

/**
 * Puts a library video or image in the project: in place of scene `index` (it keeps its place,
 * name and length), as a new scene after scene `index`, or at the end.
 */
export async function placeInProject(user: User, id: string, item: MediaItem, raw: unknown): Promise<StudioProject> {
  const place = parsePlace(raw);
  const p = view(await ownProject(user, id));
  const scene: Scene =
    item.type === "image"
      ? { id: sceneId(), type: "image", name: item.label.slice(0, 80), assetId: item.id, d: 3 }
      : { id: sceneId(), type: "video", name: item.label.slice(0, 80), assetId: item.id, inS: 0, d: clampScene(item.durationS ?? 5) };
  return writeTimeline(p, insertScene(p.timeline, scene, place));
}

// ---------- Building a video from a script (the Assistant) ----------

const newSceneInput = z.object({
  type: z.enum(["title", "color", "image", "video"]),
  name: z.string().trim().max(80).optional(),
  lengthS: z.number().min(0.5).max(MAX_SCENE_S).optional(),
  /** The shot's description (what happens in it). */
  description: z.string().trim().max(2000).optional(),
  text: z.string().max(200).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  textColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  assetId: z.string().uuid().optional(),
});

/** Adds a title card, color screen, or library image or video as a scene. Free. */
export async function addSceneToProject(user: User, id: string, raw: unknown): Promise<StudioProject> {
  const parsed = newSceneInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const a = parsed.data;
  const place = parsePlace(raw);
  const p = view(await ownProject(user, id));
  const base = { id: sceneId(), ...(a.description ? { prompt: a.description } : {}) };
  let scene: Scene;
  if (a.type === "title") scene = { ...base, type: "text", name: a.name || "Title", text: a.text ?? a.name ?? "Title", color: a.color ?? "#111111", textColor: a.textColor ?? "#ffffff", d: a.lengthS ?? 2 };
  else if (a.type === "color") scene = { ...base, type: "color", name: a.name || "Color", color: a.color ?? "#111111", d: a.lengthS ?? 1 };
  else {
    if (!a.assetId) throw new InputError(`Give the library ${a.type}'s assetId`);
    const [asset] = await db().select().from(assets).where(eq(assets.id, a.assetId));
    if (!asset || asset.type !== a.type) throw new InputError(`That isn't a library ${a.type}`);
    scene =
      a.type === "image"
        ? { ...base, type: "image", name: a.name || "Image", assetId: asset.id, d: a.lengthS ?? 3 }
        : { ...base, type: "video", name: a.name || "Video", assetId: asset.id, inS: 0, d: a.lengthS ?? clampScene(asset.durationS ?? 5) };
  }
  return writeTimeline(p, insertScene(p.timeline, scene, place));
}

const updateSceneInput = z.object({
  index: z.number().int().min(0),
  name: z.string().trim().min(1).max(80).optional(),
  lengthS: z.number().min(0.5).max(MAX_SCENE_S).optional(),
  description: z.string().trim().max(2000).optional(),
  text: z.string().max(200).optional(),
  /** An image's camera move; "None" keeps it still. */
  cameraMove: z.enum(["None", ...IMAGE_EFFECTS]).optional(),
  /** The transition from this scene into the next. */
  transitionAfter: z.object({ name: z.enum(TRANSITIONS.map((x) => x.name) as [string, ...string[]]), lengthS: z.number().min(0).max(2).optional() }).optional(),
  remove: z.boolean().optional(),
  /** Moves the scene to this position (0 is first); transitions stay between the same positions. */
  moveTo: z.number().int().min(0).optional(),
  /** A library video scene: where in the clip it starts (seconds), and the clip's own sound (0–2). */
  startInClipS: z.number().min(0).max(3600).optional(),
  clipVolume: z.number().min(0).max(2).optional(),
  /** How loud the voice-over and music are while this scene shows (0–2), on top of each track's own volume. */
  voiceLevel: z.number().min(0).max(2).optional(),
  musicLevel: z.number().min(0).max(2).optional(),
});

/** Renames, retimes, describes or removes scene `index`, sets an image's camera move, or the transition after it. Free. */
export async function updateProjectScene(user: User, id: string, raw: unknown): Promise<StudioProject> {
  const parsed = updateSceneInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const a = parsed.data;
  const p = view(await ownProject(user, id));
  const t = structuredClone(p.timeline);
  const s = t.scenes[a.index];
  if (!s) throw new InputError(`There's no scene ${a.index} (scenes are numbered from 0)`);
  if (a.remove) {
    t.scenes.splice(a.index, 1);
    if (t.transitions.length) t.transitions.splice(Math.min(a.index, t.transitions.length - 1), 1);
    return writeTimeline(p, t);
  }
  if (a.name) s.name = a.name;
  if (a.lengthS) s.d = a.lengthS;
  if (a.description != null) s.prompt = a.description || undefined;
  if (a.text != null && s.type === "text") s.text = a.text;
  if (a.cameraMove) {
    if (s.type !== "image") throw new InputError("Only an image scene has a camera move");
    s.effect = a.cameraMove === "None" ? undefined : a.cameraMove;
  }
  if (a.startInClipS != null || a.clipVolume != null) {
    if (s.type !== "video") throw new InputError("Only a library video scene has a start point and its own sound");
    if (a.startInClipS != null) s.inS = a.startInClipS;
    if (a.clipVolume != null) s.volume = a.clipVolume;
  }
  if (a.voiceLevel != null || a.musicLevel != null)
    s.levels = { ...s.levels, ...(a.voiceLevel != null ? { voice: a.voiceLevel } : {}), ...(a.musicLevel != null ? { music: a.musicLevel } : {}) };
  if (a.transitionAfter) {
    if (a.index >= t.transitions.length) throw new InputError("The last scene has no transition after it");
    const name = a.transitionAfter.name as Timeline["transitions"][number]["name"];
    t.transitions[a.index] = { name, d: name === "Cut" ? 0 : (a.transitionAfter.lengthS ?? 0.8) };
  }
  if (a.moveTo != null && a.moveTo !== a.index) {
    if (a.moveTo >= t.scenes.length) throw new InputError(`There are only ${t.scenes.length} scenes (numbered from 0)`);
    const [moved] = t.scenes.splice(a.index, 1);
    t.scenes.splice(a.moveTo, 0, moved);
  }
  return writeTimeline(p, t);
}

const genSceneInput = z.object({
  modelId: z.string().min(1),
  prompt: z.string().trim().min(1, "Describe what happens in the scene").max(2000),
  duration: z.number().int().min(1).max(MAX_SCENE_S),
  resolution: z.string().nullish(),
  generateAudio: z.boolean().default(false),
  name: z.string().trim().max(80).optional(),
});

/** A new scene made by a video model from a description (no start image); it waits in the timeline until ready. */
export async function generateProjectScene(user: User, id: string, raw: unknown): Promise<{ project: StudioProject; generation: Generation }> {
  const parsed = genSceneInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const { modelId, prompt, duration, generateAudio, name } = parsed.data;
  const place = parsePlace(raw);
  const p = view(await ownProject(user, id));
  const t = p.timeline;
  const [video] = await db().select().from(models).where(eq(models.id, modelId));
  if (!video || video.kind !== "video" || video.capabilities.hidden) throw new InputError("Pick a video model");
  const caps = video.capabilities;
  const resolution = caps.resolutions
    ? (parsed.data.resolution && caps.resolutions.includes(parsed.data.resolution) ? parsed.data.resolution : caps.resolutions.includes(t.resolution) ? t.resolution : caps.resolutions[0])
    : null;
  const ratio = modelRatio(caps.ratios, t.ratio);
  const generation = await createVideoGeneration(user, { modelId, prompt, duration, resolution, ratio, generateAudio }, { meta: { studioBridgeOf: p.id } });
  const scene: Scene = { id: sceneId(), type: "gen", name: (name || prompt).slice(0, 80), d: duration, prompt, generationId: generation.id };
  return { project: await writeTimeline(p, insertScene(t, scene, place)), generation };
}

const soundInput = z.object({
  assetId: z.string().uuid(),
  kind: z.enum(SOUND_KINDS),
  /** An added sound track of that kind; its kind's own track when left out. */
  trackId: z.string().max(64).optional(),
  name: z.string().trim().min(1).max(80).optional(),
  startS: z.number().min(0).max(3600).default(0),
  lengthS: z.number().min(0.1).max(3600).optional(),
  volume: z.number().min(0).max(2).optional(),
  fadeInS: z.number().min(0).max(10).optional(),
  fadeOutS: z.number().min(0).max(10).optional(),
});

/** Checks an added track exists and holds that kind of sound. */
function checkTrack(t: Timeline, trackId: string, kind: Sound["kind"]) {
  const track = t.tracks.find((x) => x.id === trackId);
  if (!track) throw new InputError("There's no such sound track in this project");
  if (track.kind !== kind) throw new InputError(`“${track.name}” is a track for ${soundLanes(t).find((l) => l.key === track.kind)!.name.toLowerCase()}`);
}

/** Puts library audio on a voice-over, music or sound effects track. Free. */
export async function addLibrarySound(user: User, id: string, raw: unknown): Promise<StudioProject> {
  const parsed = soundInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const a = parsed.data;
  const p = view(await ownProject(user, id));
  if (p.timeline.sounds.length >= MAX_SOUNDS) throw new InputError(`A video can have at most ${MAX_SOUNDS} sounds`);
  const [asset] = await db().select().from(assets).where(eq(assets.id, a.assetId));
  if (!asset || asset.type !== "audio") throw new InputError("That isn't library audio");
  if (a.trackId) checkTrack(p.timeline, a.trackId, a.kind);
  const music = a.kind === "music";
  const sound: Sound = {
    id: sceneId(),
    kind: a.kind,
    ...(a.trackId ? { trackId: a.trackId } : {}),
    name: a.name ?? (music ? "Music" : a.kind === "effect" ? (effectFromKey(asset.storageKey)?.title ?? "Sound effect") : "Voice-over"),
    assetId: asset.id,
    start: a.startS,
    inS: 0,
    d: a.lengthS ?? asset.durationS ?? 10,
    volume: a.volume ?? (music ? 0.4 : 1),
    fadeIn: a.fadeInS ?? 0,
    fadeOut: a.fadeOutS ?? (music ? 2 : 0),
  };
  return writeTimeline(p, { ...p.timeline, sounds: [...p.timeline.sounds, sound] });
}

const effectInput = z.object({ effectId: z.string().uuid("Give the id of a sound effect from search_sound_effects") });

/** Copies a sound effect from a search into the library and puts it on a sound effects track. Free. */
export async function addEffectSound(user: User, id: string, raw: unknown): Promise<StudioProject> {
  const parsed = effectInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  // Check the project is theirs, and has room, before copying anything.
  const p = view(await ownProject(user, id));
  if (p.timeline.sounds.length >= MAX_SOUNDS) throw new InputError(`A video can have at most ${MAX_SOUNDS} sounds`);
  const item = await importEffect(user, parsed.data.effectId);
  return addLibrarySound(user, id, { ...(item.durationS ? { lengthS: item.durationS } : {}), ...(raw as object), assetId: item.id, kind: "effect" });
}

const trackInput = z.object({
  trackId: z.string().max(64).optional(),
  kind: z.enum(SOUND_KINDS).optional(),
  name: trackSchema.shape.name.optional(),
  remove: z.boolean().optional(),
});

/** Adds a sound track (no trackId), or renames or removes an added one; a removed track's sounds move to their kind's own track. Free. */
export async function setProjectTrack(user: User, id: string, raw: unknown): Promise<StudioProject> {
  const parsed = trackInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const a = parsed.data;
  const p = view(await ownProject(user, id));
  const t = p.timeline;
  if (!a.trackId) {
    if (!a.kind || !a.name) throw new InputError("A new sound track needs a kind (voice, music or effect) and a name");
    if (t.tracks.length >= MAX_TRACKS) throw new InputError(`A video can have at most ${MAX_TRACKS} added sound tracks`);
    return writeTimeline(p, { ...t, tracks: [...t.tracks, { id: sceneId(), kind: a.kind, name: a.name }] });
  }
  const track = t.tracks.find((x) => x.id === a.trackId);
  if (!track) throw new InputError("There's no such sound track in this project");
  if (a.remove) return writeTimeline(p, withoutTrack(t, track.id));
  if (a.kind && a.kind !== track.kind) throw new InputError("A track's kind can't change. Add another track instead");
  return writeTimeline(p, { ...t, tracks: t.tracks.map((x) => (x.id === track.id ? { ...x, name: a.name ?? x.name } : x)) });
}

const soundChange = z.object({
  index: z.number().int().min(0),
  /** Moves it to an added track (it takes that track's kind), or with `kind` alone to that kind's own track. */
  trackId: z.string().max(64).optional(),
  kind: z.enum(SOUND_KINDS).optional(),
  name: z.string().trim().min(1).max(80).optional(),
  startS: z.number().min(0).max(3600).optional(),
  lengthS: z.number().min(0.1).max(3600).optional(),
  /** Where in the track it starts playing (seconds): skips the beginning. */
  startInTrackS: z.number().min(0).max(3600).optional(),
  volume: z.number().min(0).max(2).optional(),
  fadeInS: z.number().min(0).max(10).optional(),
  fadeOutS: z.number().min(0).max(10).optional(),
  remove: z.boolean().optional(),
});

/** Moves (in time or to another track), retimes, trims, sets the volume or fades of sound `index`, or removes it. Free. */
export async function updateProjectSound(user: User, id: string, raw: unknown): Promise<StudioProject> {
  const parsed = soundChange.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const a = parsed.data;
  const p = view(await ownProject(user, id));
  const t = structuredClone(p.timeline);
  const x = t.sounds[a.index];
  if (!x) throw new InputError(`There's no sound ${a.index} (sounds are numbered from 0)`);
  if (a.remove) {
    t.sounds.splice(a.index, 1);
    return writeTimeline(p, t);
  }
  if (a.trackId) {
    const kind = a.kind ?? t.tracks.find((y) => y.id === a.trackId)?.kind ?? x.kind;
    checkTrack(t, a.trackId, kind);
    x.kind = kind;
    x.trackId = a.trackId;
  } else if (a.kind) {
    x.kind = a.kind;
    x.trackId = undefined;
  }
  if (a.name) x.name = a.name;
  if (a.startS != null) x.start = a.startS;
  if (a.lengthS != null) x.d = a.lengthS;
  if (a.startInTrackS != null) x.inS = a.startInTrackS;
  if (a.volume != null) x.volume = a.volume;
  if (a.fadeInS != null) x.fadeIn = a.fadeInS;
  if (a.fadeOutS != null) x.fadeOut = a.fadeOutS;
  return writeTimeline(p, t);
}

const projectChange = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  ratio: z.enum(RATIOS).optional(),
  resolution: z.enum(RESOLUTIONS).optional(),
});

/** Renames a project or changes its shape (ratio) or resolution. Free. */
export async function updateProjectSettings(user: User, id: string, raw: unknown): Promise<StudioProject> {
  const parsed = projectChange.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const a = parsed.data;
  const p = view(await ownProject(user, id));
  return saveStudioProject(user, p.id, {
    ...(a.name ? { name: a.name } : {}),
    timeline: { ...p.timeline, ...(a.ratio ? { ratio: a.ratio } : {}), ...(a.resolution ? { resolution: a.resolution } : {}) },
  });
}

// fal's price for ElevenLabs Music: $0.60 per minute of output, rounded up to whole minutes.
const MUSIC_USD_PER_MINUTE = 0.6;
const musicInput = z.object({
  brief: z.string().trim().min(3, "Describe the music").max(500),
  lengthS: z.number().min(3).max(SUNO_SECONDS.max),
  startS: z.number().min(0).max(3600).default(0),
  volume: z.number().min(0).max(2).default(0.4),
  /** Who makes it: ElevenLabs Music (instrumental, through fal) or Suno (through sunoapi.org). */
  engine: z.enum(["elevenlabs", "suno"]).default("elevenlabs"),
  /** Suno only: a song with vocals, its lyrics (empty: Suno writes them) and title. */
  vocals: z.boolean().default(false),
  lyrics: z.string().trim().max(5000).optional(),
  title: z.string().trim().max(80).optional(),
});

/** Music made to a brief, put on the music lane once made: ElevenLabs (instrumental) or Suno (instrumental or a song). */
export async function addMusicSound(user: User, id: string, raw: unknown): Promise<{ project: StudioProject; generation: Generation }> {
  const parsed = musicInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const { brief, lengthS, startS, volume, engine, vocals, lyrics, title } = parsed.data;
  const suno = engine === "suno";
  const p = view(await ownProject(user, id));
  if (p.timeline.sounds.length >= MAX_SOUNDS) throw new InputError(`A video can have at most ${MAX_SOUNDS} sounds`);
  if (!suno && vocals) throw new InputError("Songs with vocals need Suno");
  if (!suno && lengthS > 300) throw new InputError("ElevenLabs music is at most 300 seconds");
  if (suno && !secret("SUNO_API_KEY")) throw new InputError("Suno needs a sunoapi.org key (Settings)");
  if (!suno && !secret("FAL_KEY")) throw new InputError("Making music needs a fal key (Settings)");
  const modelId = suno ? "studio-suno" : "studio-music";
  const [model] = await db()
    .select()
    .from(models)
    .where(and(eq(models.id, modelId), eq(models.enabled, true)));
  if (!model) throw new InputError(`${suno ? "Suno" : "Music"} isn't set up on this server yet (run the seed)`);
  const seconds = suno ? Math.min(SUNO_SECONDS.max, Math.max(SUNO_SECONDS.min, Math.round(lengthS))) : Math.round(lengthS);
  const music: SunoMusic = { brief, seconds, instrumental: !vocals, ...(vocals && lyrics ? { lyrics } : {}), ...(title ? { title } : {}) };
  const generation = await reserveAndCreateGeneration({
    userId: user.id,
    model,
    kind: "tts",
    inputs: { prompt: brief, music, studioVoiceOf: p.id },
    estCostMicros: suno ? Math.round(model.pricing.usd * MICROS) : Math.round(Math.ceil(seconds / 60) * MUSIC_USD_PER_MINUTE * MICROS),
  });
  await enqueueOrRelease(generation);
  const name = (title || brief).slice(0, 80);
  const sound: Sound = { id: sceneId(), kind: "music", name, generationId: generation.id, start: startS, inS: 0, d: seconds, volume, fadeIn: 0, fadeOut: 2 };
  return { project: await writeTimeline(p, { ...p.timeline, sounds: [...p.timeline.sounds, sound] }), generation };
}

const overlayInput = z.object({
  prompt: z.string().trim().min(3, "Describe the overlay").max(2000),
  name: z.string().trim().max(80).optional(),
  startS: z.number().min(0).max(3600).default(0),
  lengthS: z.number().min(0.5).max(MAX_SCENE_S).default(4),
});

/** Claude writes an animated overlay (text or graphics over the video) and it's placed at startS. Free. */
export async function addOverlay(user: User, id: string, raw: unknown): Promise<StudioProject> {
  const parsed = overlayInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const a = parsed.data;
  const p = view(await ownProject(user, id));
  if (p.timeline.overlays.length >= MAX_OVERLAYS) throw new InputError(`A video can have at most ${MAX_OVERLAYS} overlays`);
  const [width, height] = outputSize(p.timeline);
  const seconds = Math.round(a.lengthS * 10) / 10;
  if (isDryRun()) return p;
  const html = await writeOverlay({ prompt: a.prompt, width, height, seconds });
  // Read again: the project may have changed while Claude was writing.
  const now = view(await ownProject(user, id));
  const overlay: Overlay = { id: sceneId(), name: (a.name || a.prompt).slice(0, 80), prompt: a.prompt, html, start: a.startS, d: seconds };
  return writeTimeline(now, { ...now.timeline, overlays: [...now.timeline.overlays, overlay] });
}

const overlayChange = z.object({
  index: z.number().int().min(0),
  change: z.string().trim().max(2000).optional(),
  name: z.string().trim().max(80).optional(),
  startS: z.number().min(0).max(3600).optional(),
  lengthS: z.number().min(0.5).max(MAX_SCENE_S).optional(),
  remove: z.boolean().optional(),
});

/** Moves, renames, removes or (through Claude) changes an overlay. */
export async function updateOverlay(user: User, id: string, raw: unknown): Promise<StudioProject> {
  const parsed = overlayChange.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const a = parsed.data;
  const p = view(await ownProject(user, id));
  const ov = p.timeline.overlays[a.index];
  if (!ov) throw new InputError(`There's no overlay ${a.index}`);
  if (a.remove) return writeTimeline(p, { ...p.timeline, overlays: p.timeline.overlays.filter((_, i) => i !== a.index) });
  const d = a.lengthS != null ? Math.round(a.lengthS * 10) / 10 : ov.d;
  let html = ov.html;
  let prompt = ov.prompt;
  if (a.change && !isDryRun()) {
    html = await changeOverlay({ html: ov.html, change: a.change, seconds: d });
    prompt = `${ov.prompt}\nThen: ${a.change}`.slice(-2000);
  }
  const now = view(await ownProject(user, id));
  const at = now.timeline.overlays.findIndex((x) => x.id === ov.id);
  if (at < 0) throw new InputError("That overlay was removed meanwhile");
  const overlays = [...now.timeline.overlays];
  overlays[at] = { ...ov, html, prompt, d, name: a.name || ov.name, start: a.startS ?? ov.start };
  return writeTimeline(now, { ...now.timeline, overlays });
}
