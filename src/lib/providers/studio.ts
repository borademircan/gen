import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { readObject } from "@/lib/storage";
import { bridgeFrames, renderStudio, type StudioMedia } from "@/lib/studio-render";
import { sceneSchema, timelineSchema, type Scene } from "@/lib/studio-timeline";
import type { ModelProvider, ProviderResult } from "./types";

// Studio jobs run inside the worker (like Animation, so a restart loses one in progress), free:
// - studio-render joins the timeline's scenes with ffmpeg (lib/studio-render);
// - studio-frames draws the last frame of one scene and the first of the next, which a video
//   model then uses as the start and end of a scene generated to go between them.

type Made = ProviderResult["outputs"];
const jobs = new Map<string, { done: false } | { done: true; outputs: Made } | { done: true; error: string }>();

async function loadMedia(scenes: Scene[]): Promise<StudioMedia> {
  const ids = [...new Set(scenes.flatMap((s) => ("assetId" in s ? [s.assetId] : [])))];
  const rows = ids.length ? await db().select().from(schema.assets).where(inArray(schema.assets.id, ids)) : [];
  const media: StudioMedia = new Map();
  for (const r of rows) media.set(r.id, { data: await readObject(r.storageKey), contentType: r.contentType });
  return media;
}

async function make(inputs: Record<string, unknown>, signal: AbortSignal): Promise<Made> {
  if (inputs.frames) {
    const f = inputs.frames as { ratio?: unknown; resolution?: unknown; before?: unknown; after?: unknown };
    const shape = timelineSchema.safeParse({ ratio: f.ratio, resolution: f.resolution, scenes: [], transitions: [] });
    const before = sceneSchema.safeParse(f.before);
    const after = sceneSchema.safeParse(f.after);
    if (!shape.success || !before.success || !after.success) throw new Error("The scenes to bridge are damaged. Try again from Studio.");
    const r = await bridgeFrames(shape.data, before.data, after.data, await loadMedia([before.data, after.data]), signal);
    return r.frames.map((data) => ({ data, contentType: "image/png", width: r.width, height: r.height }));
  }
  const parsed = timelineSchema.safeParse(inputs.timeline);
  if (!parsed.success) throw new Error("This render's timeline is damaged. Render it again from Studio.");
  const t = parsed.data;
  const r = await renderStudio(t, await loadMedia(t.scenes), signal);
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
