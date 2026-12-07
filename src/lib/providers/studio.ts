import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { readObject } from "@/lib/storage";
import { renderStudio, type StudioMedia } from "@/lib/studio-render";
import { timelineSchema } from "@/lib/studio-timeline";
import type { ModelProvider, ProviderResult } from "./types";

// Studio renders: the worker joins the timeline's scenes with ffmpeg (lib/studio-render). Free, and
// like Animation it runs inside the worker, so a restart loses a render in progress.

type Made = { video: Buffer; seconds: number; width: number; height: number };
const jobs = new Map<string, { done: false } | ({ done: true } & Made) | { done: true; error: string }>();

async function make(inputs: Record<string, unknown>, signal: AbortSignal): Promise<Made> {
  const parsed = timelineSchema.safeParse(inputs.timeline);
  if (!parsed.success) throw new Error("This render's timeline is damaged. Render it again from Studio.");
  const t = parsed.data;
  const ids = [...new Set(t.scenes.flatMap((s) => ("assetId" in s ? [s.assetId] : [])))];
  const rows = ids.length ? await db().select().from(schema.assets).where(inArray(schema.assets.id, ids)) : [];
  const media: StudioMedia = new Map();
  for (const r of rows) media.set(r.id, { data: await readObject(r.storageKey), contentType: r.contentType });
  return renderStudio(t, media, signal);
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
      .then((r) => jobs.set(jobId, { done: true, ...r }))
      .catch((e: unknown) => jobs.set(jobId, { done: true, error: e instanceof Error ? e.message : String(e) }))
      .finally(() => clearInterval(watch));
    return { jobId };
  },

  async check(_model, jobId) {
    const r = jobs.get(jobId);
    if (!r) return { state: "failed", error: "The worker restarted while the video was being rendered. Render it again." };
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
    if (!r?.done || !("video" in r)) throw new Error("The render is no longer available. Render it again.");
    return {
      outputs: [{ data: r.video, contentType: "video/mp4", width: r.width, height: r.height, durationS: Math.max(1, Math.round(r.seconds)) }],
      costMicros: 0,
    };
  },
};
