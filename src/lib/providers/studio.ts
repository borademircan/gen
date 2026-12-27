import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { snapshotHtml } from "@/lib/animation/render";
import { makeMusic } from "@/lib/animation/voice";
import { designAssetIds, designDocSchema, designHtml, pageCanvas } from "@/lib/design-doc";
import { refreshSecrets } from "@/lib/secrets";
import { readObject } from "@/lib/storage";
import { bridgeFrames, probeSeconds, renderStudio, splitScenes, type StudioMedia } from "@/lib/studio-render";
import { MAX_SCENE_S, MIN_SCENE_S, RATIOS, RESOLUTIONS, sceneSchema, timelineSchema, type Scene, type Sound, type Timeline } from "@/lib/studio-timeline";
import type { ModelProvider, ProviderResult } from "./types";

// Studio jobs run inside the worker (like Animation, so a restart loses one in progress), free:
// - studio-render joins the timeline's scenes with ffmpeg (lib/studio-render), or with `carousel`
//   then cuts the result into one clip per scene;
// - studio-music makes instrumental music for a sound lane (ElevenLabs Music through fal);
// - studio-frames draws the last frame of one scene and the first of the next, which a video
//   model then uses as the start and end of a scene generated to go between them;
// - design-render draws each page of a design to a PNG (lib/design-doc).

type Made = ProviderResult["outputs"];
const jobs = new Map<string, { done: false } | { done: true; outputs: Made } | { done: true; error: string }>();

async function loadMedia(scenes: Scene[], sounds: Sound[] = []): Promise<StudioMedia> {
  const ids = [...new Set([...scenes.flatMap((s) => ("assetId" in s ? [s.assetId] : [])), ...sounds.flatMap((s) => (s.assetId ? [s.assetId] : []))])];
  const rows = ids.length ? await db().select().from(schema.assets).where(inArray(schema.assets.id, ids)) : [];
  const media: StudioMedia = new Map();
  for (const r of rows) media.set(r.id, { data: await readObject(r.storageKey), contentType: r.contentType });
  return media;
}

async function make(inputs: Record<string, unknown>, signal: AbortSignal): Promise<Made> {
  if (inputs.music) {
    // Music for a Studio sound lane: instrumental, made to a brief.
    const m = inputs.music as { brief?: unknown; seconds?: unknown };
    const seconds = Number(m.seconds);
    if (typeof m.brief !== "string" || !(seconds > 0)) throw new Error("This music job is damaged. Make it again from Studio.");
    await refreshSecrets();
    const made = await makeMusic(m.brief, seconds);
    if ("error" in made) throw new Error(`Couldn't make the music: ${made.error}.`);
    return [{ data: made.audio, contentType: made.contentType, durationS: Math.round(seconds) }];
  }
  if (inputs.frames) {
    const f = { ...(inputs.frames as { ratio?: unknown; resolution?: unknown; before?: unknown; after?: unknown }) };
    // A canvas Bridge: two images (filled in as they're made), each fitted to the same shape.
    const ids = inputs.frameAssetIds;
    if (Array.isArray(ids)) {
      if (ids.length !== 2 || ids.some((x) => typeof x !== "string")) throw new Error("One of the two images to bridge is missing");
      const still = (assetId: string, n: number) => ({ id: `b${n}`, type: "image", name: n ? "To" : "From", d: 1, assetId });
      f.before = still(ids[0] as string, 0);
      f.after = still(ids[1] as string, 1);
    }
    const shape = timelineSchema.safeParse({ ratio: f.ratio, resolution: f.resolution, scenes: [], transitions: [] });
    const before = sceneSchema.safeParse(f.before);
    const after = sceneSchema.safeParse(f.after);
    if (!shape.success || !before.success || !after.success) throw new Error("The scenes to bridge are damaged. Try again from Studio.");
    const r = await bridgeFrames(shape.data, before.data, after.data, await loadMedia([before.data, after.data]), signal);
    return r.frames.map((data) => ({ data, contentType: "image/png", width: r.width, height: r.height }));
  }
  if (inputs.design) return drawDesign(inputs.design);
  if (inputs.join) return join(inputs, signal);
  const parsed = timelineSchema.safeParse(inputs.timeline);
  if (!parsed.success) throw new Error("This render's timeline is damaged. Render it again from Studio.");
  const t = parsed.data;
  const r = await renderStudio(t, await loadMedia(t.scenes, t.sounds), signal);
  if (inputs.carousel) {
    // One clip per scene, in order: a video carousel's slides.
    const clips = await splitScenes(r.video, t, signal);
    return clips.map((c) => ({ data: c.video, contentType: "video/mp4", width: r.width, height: r.height, durationS: Math.max(1, Math.round(c.seconds)) }));
  }
  return [{ data: r.video, contentType: "video/mp4", width: r.width, height: r.height, durationS: Math.max(1, Math.round(r.seconds)) }];
}

/** A design (lib/design-doc): each page drawn by the browser to a PNG, in page order, its images inlined. */
async function drawDesign(raw: unknown): Promise<Made> {
  const parsed = designDocSchema.safeParse(raw);
  if (!parsed.success) throw new Error("This design is damaged. Export it again from the design.");
  const d = parsed.data;
  const ids = designAssetIds(d);
  const rows = ids.length ? await db().select().from(schema.assets).where(inArray(schema.assets.id, ids)) : [];
  const src = new Map<string, string>();
  for (const r of rows) src.set(r.id, `data:${r.contentType};base64,${(await readObject(r.storageKey)).toString("base64")}`);
  const out: Made = [];
  for (const i of d.pages.keys()) {
    const page = pageCanvas(d, i);
    const png = await snapshotHtml(designHtml(page, (id) => src.get(id)), d.width, d.height, { transparent: !page.background });
    out.push({ data: png, contentType: "image/png", width: d.width, height: d.height });
  }
  return out;
}

/**
 * A canvas Join node: its clips one after another (cuts, each played whole up to a minute) and the
 * soundtrack laid under them from the start, as long as the clips run.
 */
async function join(inputs: Record<string, unknown>, signal: AbortSignal): Promise<Made> {
  const j = inputs.join as { ratio?: unknown; resolution?: unknown; clipSound?: unknown; audioVolume?: unknown };
  const ids = Array.isArray(inputs.videoAssetIds) ? (inputs.videoAssetIds as unknown[]) : [];
  if (!ids.length || ids.some((id) => typeof id !== "string")) throw new Error("A clip to join is missing");
  const ratio = (RATIOS as readonly string[]).includes(String(j.ratio)) ? (j.ratio as Timeline["ratio"]) : "16:9";
  const resolution = (RESOLUTIONS as readonly string[]).includes(String(j.resolution)) ? (j.resolution as Timeline["resolution"]) : "720p";
  const audioId = typeof inputs.audioAssetId === "string" ? inputs.audioAssetId : null;
  const rows = await db().select().from(schema.assets).where(inArray(schema.assets.id, [...(ids as string[]), ...(audioId ? [audioId] : [])]));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const media: StudioMedia = new Map();
  const length = async (id: string) => {
    const r = byId.get(id)!;
    const data = await readObject(r.storageKey);
    media.set(id, { data, contentType: r.contentType });
    return (await probeSeconds(data, signal)) ?? r.durationS ?? null;
  };
  const scenes: Scene[] = [];
  for (const [n, id] of (ids as string[]).entries()) {
    if (byId.get(id)?.type !== "video") throw new Error(`Clip ${n + 1} isn't a video`);
    const s = await length(id);
    if (!s) throw new Error(`Couldn't read how long clip ${n + 1} is`);
    scenes.push({ id: `c${n}`, name: `Clip ${n + 1}`, type: "video", assetId: id, inS: 0, d: Math.min(MAX_SCENE_S, Math.max(MIN_SCENE_S, s)), volume: j.clipSound === false ? 0 : 1 });
  }
  const total = scenes.reduce((sum, s) => sum + s.d, 0);
  const sounds: Sound[] = [];
  if (audioId) {
    if (byId.get(audioId)?.type !== "audio") throw new Error("The soundtrack isn't an audio track");
    const s = await length(audioId);
    if (!s) throw new Error("Couldn't read how long the soundtrack is");
    const volume = Math.min(2, Math.max(0, Number(j.audioVolume ?? 1)));
    sounds.push({ id: "soundtrack", kind: "music", name: "Soundtrack", assetId: audioId, start: 0, inS: 0, d: Math.max(0.1, Math.min(s, total)), volume, fadeIn: 0, fadeOut: Math.min(1, total / 4) });
  }
  const t = timelineSchema.parse({ ratio, resolution, scenes, transitions: scenes.slice(1).map(() => ({ name: "Cut", d: 0 })), sounds });
  const r = await renderStudio(t, media, signal);
  return [{ data: r.video, contentType: "video/mp4", width: r.width, height: r.height, durationS: Math.max(1, Math.round(r.seconds)) }];
}

export const studioProvider: ModelProvider = {
  name: "Studio",
  configured: () => true,

  async submit(_model, inputs) {
    const jobId = randomUUID();
    jobs.set(jobId, { done: false });
    // Cancelling marks the job failed in the database; this notices it and stops ffmpeg.
    const abort = new AbortController();
    const watch = setInterval(() => {
      db()
        .select({ status: schema.generations.status })
        .from(schema.generations)
        .where(eq(schema.generations.providerJobId, jobId))
        .then(([g]) => g?.status === "failed" && abort.abort())
        .catch(() => {});
    }, 3000);
    make(inputs, abort.signal)
      .then((outputs) => jobs.set(jobId, { done: true, outputs }))
      .catch((e: unknown) => jobs.set(jobId, { done: true, error: e instanceof Error ? e.message : String(e) }))
      .finally(() => clearInterval(watch));
    return { jobId };
  },

  async check(_model, jobId) {
    const r = jobs.get(jobId);
    if (!r) return { state: "failed", error: "The worker restarted while this was running. Try again." };
    if (!r.done) return { state: "pending" };
    if ("error" in r) {
      jobs.delete(jobId);
      return { state: "failed", error: r.error };
    }
    return { state: "done" };
  },

  async result(_model, jobId): Promise<ProviderResult> {
    const r = jobs.get(jobId);
    jobs.delete(jobId);
    if (!r?.done || !("outputs" in r)) throw new Error("The result is no longer available. Try again.");
    return { outputs: r.outputs, costMicros: 0 };
  },
};
