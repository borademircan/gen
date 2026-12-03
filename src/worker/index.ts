import "dotenv/config";
import { createHash } from "node:crypto";
import { Worker, type Job } from "bullmq";
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Generation, Model } from "@/db/schema";
import { env } from "@/lib/env";
import { IMAGE_SIZES, imageCostMicros, MICROS, tokenCostMicros, type ImageSize } from "@/lib/pricing";
import { getProvider, type ProviderResult } from "@/lib/providers";
import { enqueuePoll, enqueueSubmit, QUEUE_NAME, redisConnection, type PollJob, type SubmitJob } from "@/lib/queue";
import { zipSync } from "fflate";
import { loadAllPhotos, loadReferenceImages } from "@/lib/characters";
import { uploadToFal } from "@/lib/providers/fal";
import { refreshSecrets } from "@/lib/secrets";
import { audioDurationSeconds } from "@/lib/audio";
import type { ImageInputs, StartImage, TalkInputs, TrainingInputs, TtsInputs, VideoInputs } from "@/lib/providers/types";
import { deleteObject, extForContentType, putObject, readObject } from "@/lib/storage";

const { generations, models, assets, spendLedger, characters } = schema;

const MAX_POLLS = 90; // with the backoff below, roughly 20 minutes (video can take several)
const pollDelay = (attempt: number) => Math.min(1500 * 1.3 ** attempt, 15_000);
const MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024;

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Node's fetch reports network problems as "fetch failed"; the real reason is in `cause`. */
const withCause = (e: Error) => {
  const cause = (e as Error & { cause?: unknown }).cause;
  return cause ? `${e.message} (${msg(cause)})` : e.message;
};

async function load(id: string): Promise<{ gen: Generation; model: Model } | null> {
  const [row] = await db()
    .select({ gen: generations, model: models })
    .from(generations)
    .innerJoin(models, eq(models.id, generations.modelId))
    .where(eq(generations.id, id));
  return row ?? null;
}

async function markFailed(id: string, error: string) {
  await db()
    .update(generations)
    .set({ status: "failed", error: error.slice(0, 1000), completedAt: new Date() })
    .where(and(eq(generations.id, id), inArray(generations.status, ["queued", "running", "finalizing"])));
  console.warn(`[worker] ${id} failed: ${error}`);
  // Jobs waiting on this one's output can't go ahead (and aren't charged).
  for (const dep of DEPENDENCIES) {
    const waiting = await db()
      .update(generations)
      .set({ status: "failed", error: dep.failMessage, completedAt: new Date() })
      .where(and(eq(generations.status, "queued"), sql`${generations.inputs}->>${dep.key} = ${id}`))
      .returning({ id: generations.id });
    for (const w of waiting) console.warn(`[worker] ${w.id} failed: it was waiting on ${id}`);
  }
}

/**
 * Chained jobs: a character video waits for its keyframe image, a talking clip for its voice
 * track. The waiting job stays queued (its cost reserved) until the first one's output exists.
 */
const DEPENDENCIES = [
  { key: "keyframeGenerationId", fills: "startAssetId", failMessage: "The keyframe image failed, so the video wasn't made" },
  { key: "audioGenerationId", fills: "audioAssetId", failMessage: "The voice track failed, so the clip wasn't made" },
] as const;

/** Once a job's output exists, start the jobs that were waiting for it. */
async function releaseDependents(doneId: string) {
  for (const dep of DEPENDENCIES) {
    const waiting = await db()
      .select()
      .from(generations)
      .where(and(eq(generations.status, "queued"), sql`${generations.inputs}->>${dep.key} = ${doneId}`));
    if (waiting.length === 0) continue;
    const [output] = await db()
      .select({ id: assets.id })
      .from(assets)
      .where(eq(assets.generationId, doneId))
      .orderBy(assets.storageKey)
      .limit(1);
    for (const w of waiting) {
      if (!output) {
        await markFailed(w.id, `${dep.failMessage} (no output)`);
        continue;
      }
      await db()
        .update(generations)
        .set({ inputs: { ...w.inputs, [dep.fills]: output.id } })
        .where(eq(generations.id, w.id));
      await enqueueSubmit(w.id);
      console.info(`[worker] ${w.id} input ready (${dep.fills}), queued`);
    }
  }
}

// Webhooks only help when the provider can reach us, i.e. on the public HTTPS URL.
function webhookUrlFor(provider: Model["provider"]): string | undefined {
  if (provider === "mock") return undefined;
  const url = env().APP_URL;
  return url.startsWith("https://") ? `${url.replace(/\/$/, "")}/api/webhooks/${provider}` : undefined;
}

/**
 * What the job cost. Uses the provider's billed token count when it reports one (BytePlus);
 * otherwise computes from the list price and the actual output size.
 */
function actualCostMicros(gen: Generation, model: Model, res: ProviderResult, talkSeconds?: number | null): number {
  if (model.pricing.unit === "mtoken") {
    return res.billedTokens != null
      ? tokenCostMicros(model.pricing, res.billedTokens, { resolution: (gen.inputs as VideoInputs).resolution })
      : gen.estCostMicros;
  }
  if (model.pricing.unit === "kchar") {
    // Text-to-speech is priced per 1,000 characters of text.
    return Math.round((String((gen.inputs as TtsInputs).text).length / 1000) * model.pricing.usd * MICROS);
  }
  if (gen.kind === "lipsync" && model.pricing.unit === "second") {
    // The clip is as long as its voice track (rounded up to whole seconds).
    const seconds = res.outputs[0]?.durationS ?? talkSeconds;
    return seconds ? Math.round(Math.ceil(seconds) * model.pricing.usd * MICROS) : gen.estCostMicros;
  }
  if (gen.kind !== "image") return gen.estCostMicros;
  const [fw, fh] = IMAGE_SIZES[gen.inputs.imageSize as ImageSize] ?? [1024, 1024];
  return res.outputs.reduce((sum, o) => sum + imageCostMicros(model.pricing, o.width ?? fw, o.height ?? fh, 1), 0);
}

async function loadStartImage(gen: Generation): Promise<StartImage | undefined> {
  // A video's first frame, or a talking clip's face.
  const id = (gen.inputs as VideoInputs).startAssetId ?? (gen.inputs as TalkInputs).imageAssetId;
  if (!id) return undefined;
  const [asset] = await db().select().from(assets).where(eq(assets.id, id));
  if (!asset || asset.type !== "image") throw new Error("Start image not found");
  return { data: await readObject(asset.storageKey), contentType: asset.contentType };
}

/** One-click apps: the images an image step edits or combines, in the recipe's order. */
async function loadInputImages(gen: Generation): Promise<StartImage[] | undefined> {
  const ids = (gen.inputs as ImageInputs).inputImageAssetIds;
  if (!ids?.length) return undefined;
  const rows = await db().select().from(assets).where(inArray(assets.id, ids));
  return Promise.all(
    ids.map(async (id) => {
      const a = rows.find((r) => r.id === id);
      if (!a) throw new Error("An input image is missing");
      return { data: await readObject(a.storageKey), contentType: a.contentType };
    }),
  );
}

async function loadAudioTrack(gen: Generation): Promise<{ file: StartImage; seconds: number | null } | undefined> {
  const id = (gen.inputs as TalkInputs).audioAssetId;
  if (gen.kind !== "lipsync" || !id) return undefined;
  const [asset] = await db().select().from(assets).where(eq(assets.id, id));
  if (!asset || asset.type !== "audio") throw new Error("Voice track not found");
  return { file: { data: await readObject(asset.storageKey), contentType: asset.contentType }, seconds: asset.durationS };
}

/** All of the character's photos as one zip, the format fal's trainer takes. */
async function trainingZip(gen: Generation): Promise<StartImage> {
  const photos = await loadAllPhotos((gen.inputs as TrainingInputs).characterId);
  if (photos.length === 0) throw new Error("Character has no photos");
  const files = Object.fromEntries(photos.map((p) => [p.name, new Uint8Array(p.data)]));
  return { data: Buffer.from(zipSync(files, { level: 0 })), contentType: "application/zip" };
}

/**
 * fal hosts the trained weights. If that link stops working, upload our own copy again and
 * remember the new link, so the character keeps working.
 */
async function ensureLoraUrl(gen: Generation) {
  const i = gen.inputs as ImageInputs;
  const ok = await fetch(i.loraUrl!, { method: "HEAD", signal: AbortSignal.timeout(15_000) })
    .then((r) => r.ok)
    .catch(() => false);
  if (ok) return;
  const [c] = await db().select().from(characters).where(eq(characters.id, i.characterId!));
  if (!c?.loraStorageKey) throw new Error("The trained LoRA isn't available any more. Train the character again.");
  const url = await uploadToFal({ data: await readObject(c.loraStorageKey), contentType: "application/octet-stream" });
  await db().update(characters).set({ loraUrl: url }).where(eq(characters.id, c.id));
  gen.inputs = { ...gen.inputs, loraUrl: url };
  await db().update(generations).set({ inputs: gen.inputs }).where(eq(generations.id, gen.id));
  console.info(`[worker] ${gen.id} re-uploaded LoRA for character ${c.id}`);
}

/** Stores trained weights and switches the character to use them. */
async function finalizeTraining(gen: Generation, model: Model, res: ProviderResult) {
  const t = gen.inputs as TrainingInputs;
  await db().insert(spendLedger).values({
    userId: gen.userId,
    generationId: gen.id,
    amountMicros: gen.estCostMicros, // fal prices training per step, fixed by the steps chosen
    basis: model.provider === "mock" ? "simulated" : "list-price",
  });
  await db().update(generations).set({ costMicros: gen.estCostMicros }).where(eq(generations.id, gen.id));

  try {
    const out = res.outputs[0];
    const data = out.data ?? (await download(out.url!));
    const key = `characters/${t.characterId}/lora-${gen.id}.safetensors`;
    const [c] = await db().select().from(characters).where(eq(characters.id, t.characterId));
    if (!c) {
      await markFailed(gen.id, "The character was deleted while training");
      return;
    }
    await putObject(key, data, "application/octet-stream");
    await db()
      .update(characters)
      .set({
        mode: "lora",
        loraUrl: out.url ?? `mock://lora/${gen.id}`,
        loraStorageKey: key,
        triggerWord: t.triggerWord,
        loraTrainedAt: new Date(),
      })
      .where(eq(characters.id, t.characterId));
    if (c.loraStorageKey && c.loraStorageKey !== key) await deleteObject(c.loraStorageKey); // keep only the latest
    await db().update(generations).set({ status: "succeeded", completedAt: new Date() }).where(eq(generations.id, gen.id));
    console.info(`[worker] ${gen.id} training done for character ${t.characterId} (${data.length} bytes)`);
  } catch (e) {
    await markFailed(gen.id, `Storing the trained weights failed: ${msg(e)}`);
  }
}

async function handleSubmit(job: Job<SubmitJob>) {
  const row = await load(job.data.generationId);
  if (!row || row.gen.status !== "queued") return;
  const { gen, model } = row;
  const vi = gen.inputs as VideoInputs & TalkInputs & { keyframeGenerationId?: string };
  if (vi.keyframeGenerationId && !vi.startAssetId) return; // waits for its keyframe
  if (vi.audioGenerationId && !vi.audioAssetId) return; // waits for its voice track
  const provider = getProvider(model.provider);
  if (model.provider === "fal" && (gen.inputs as ImageInputs).loraUrl) await ensureLoraUrl(gen);
  if (!provider.configured()) {
    // The key may have just been saved on the Keys page; re-read before giving up.
    await refreshSecrets(true);
  }
  if (!provider.configured()) {
    await markFailed(gen.id, `No ${provider.name} API key is set. An owner can add one on the Keys page.`);
    return;
  }
  const { jobId } = await provider.submit(model, gen.inputs, {
    webhookUrl: webhookUrlFor(model.provider),
    endUserId: createHash("sha256").update(gen.userId).digest("hex"),
    startImage: await loadStartImage(gen),
    audio: (await loadAudioTrack(gen))?.file,
    referenceImages:
      (gen.inputs as ImageInputs).characterId && model.capabilities.supportsReferences
        ? await loadReferenceImages((gen.inputs as ImageInputs).characterId!, model.capabilities.maxReferences ?? 4)
        : await loadInputImages(gen),
    trainingArchive: gen.kind === "train" ? await trainingZip(gen) : undefined,
  });
  await db()
    .update(generations)
    .set({ status: "running", providerJobId: jobId, startedAt: new Date() })
    .where(and(eq(generations.id, gen.id), eq(generations.status, "queued")));
  await enqueuePoll(gen.id, 1500, 0);
  console.info(`[worker] ${gen.id} submitted to ${provider.name} as ${jobId}`);
}

async function handlePoll(job: Job<PollJob>) {
  const row = await load(job.data.generationId);
  if (!row || row.gen.status !== "running" || !row.gen.providerJobId) return;
  const { gen, model } = row;
  const result = await getProvider(model.provider).check(model, gen.providerJobId!, gen.inputs);

  if (result.state === "pending") {
    const attempt = job.data.attempt;
    // Training runs much longer than images/video: allow about an hour.
    if (attempt >= (gen.kind === "train" ? 240 : MAX_POLLS)) await markFailed(gen.id, "Timed out waiting for the provider");
    else await enqueuePoll(gen.id, pollDelay(attempt), attempt + 1);
    return;
  }
  if (result.state === "failed") {
    await markFailed(gen.id, result.error);
    return;
  }
  await finalize(gen, model);
}

async function download(url: string): Promise<Buffer> {
  const u = new URL(url);
  // Plain HTTP is allowed only for a localhost test server outside production.
  const localTest = process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1"].includes(u.hostname);
  if (u.protocol !== "https:" && !localTest) throw new Error("Refusing non-HTTPS output URL");
  const res = await fetch(u);
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
  if (Number(res.headers.get("content-length") ?? 0) > MAX_DOWNLOAD_BYTES) throw new Error("Output too large");
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_DOWNLOAD_BYTES) throw new Error("Output too large");
  return buf;
}

async function finalize(gen: Generation, model: Model) {
  // Claim the job so a webhook-triggered poll and a scheduled poll can't both finalize it.
  const [claimed] = await db()
    .update(generations)
    .set({ status: "finalizing" })
    .where(and(eq(generations.id, gen.id), eq(generations.status, "running")))
    .returning({ id: generations.id });
  if (!claimed) return;

  let res: ProviderResult;
  try {
    res = await getProvider(model.provider).result(model, gen.providerJobId!, gen.inputs);
  } catch (e) {
    await markFailed(gen.id, msg(e));
    return;
  }
  if (gen.kind === "train") return finalizeTraining(gen, model, res);
  const outputs = res.outputs;

  // The provider did the work, so record the spend before storing (even if storing fails).
  let talkSeconds: number | null = null;
  if (gen.kind === "lipsync" && (gen.inputs as TalkInputs).audioAssetId) {
    const [a] = await db()
      .select({ s: assets.durationS })
      .from(assets)
      .where(eq(assets.id, (gen.inputs as TalkInputs).audioAssetId!));
    talkSeconds = a?.s ?? null;
  }
  const costMicros = actualCostMicros(gen, model, res, talkSeconds);
  const [fw, fh] = IMAGE_SIZES[gen.inputs.imageSize as ImageSize] ?? [null, null];
  await db().transaction(async (tx) => {
    await tx.insert(spendLedger).values({
      userId: gen.userId,
      generationId: gen.id,
      amountMicros: costMicros,
      basis: model.provider === "mock" ? "simulated" : "list-price",
    });
    await tx.update(generations).set({ costMicros }).where(eq(generations.id, gen.id));
  });

  try {
    for (const [i, o] of outputs.entries()) {
      const data = o.data ?? (await download(o.url!));
      const key = `generations/${gen.id}/${i}.${extForContentType(o.contentType)}`;
      await putObject(key, data, o.contentType);
      const isAudio = o.contentType.startsWith("audio/");
      // Speech outputs carry no length, so measure it (talking clips are billed by it).
      const measured = isAudio && o.durationS == null ? audioDurationSeconds(data, o.contentType) : null;
      await db().insert(assets).values({
        generationId: gen.id,
        type: o.contentType.startsWith("video/") ? "video" : isAudio ? "audio" : "image",
        storageKey: key,
        contentType: o.contentType,
        width: isAudio ? null : (o.width ?? fw),
        height: isAudio ? null : (o.height ?? fh),
        durationS: o.durationS ?? (measured != null ? Math.ceil(measured) : (gen.kind === "lipsync" ? talkSeconds : null)),
      });
    }
    await db()
      .update(generations)
      .set({ status: "succeeded", completedAt: new Date() })
      .where(eq(generations.id, gen.id));
    await releaseDependents(gen.id);
    console.info(`[worker] ${gen.id} succeeded: ${outputs.length} output(s), cost ${costMicros} micro-USD`);
  } catch (e) {
    await markFailed(gen.id, `Storing the output failed: ${msg(e)}`);
  }
}

/** After a restart: resume polling running jobs and fail ones interrupted mid-finalize. */
async function recover() {
  const running = await db().select({ id: generations.id }).from(generations).where(eq(generations.status, "running"));
  for (const { id } of running) await enqueuePoll(id, 1000, 0, `recover-${Date.now()}`);

  const stale = new Date(Date.now() - 5 * 60_000);
  const stuck = await db()
    .select({ id: generations.id })
    .from(generations)
    .where(and(eq(generations.status, "finalizing"), lt(generations.startedAt, stale)));
  for (const { id } of stuck) await markFailed(id, "Interrupted while saving the output");

  // Chained jobs whose first step finished (or failed) while the worker was down.
  for (const dep of DEPENDENCIES) {
    const waiting = await db()
      .select({ id: generations.id, first: sql<string>`${generations.inputs}->>${dep.key}`, filled: sql<string | null>`${generations.inputs}->>${dep.fills}` })
      .from(generations)
      .where(and(eq(generations.status, "queued"), sql`${generations.inputs} ? ${dep.key}`));
    for (const w of waiting) {
      if (w.filled) continue;
      const [first] = await db().select({ status: generations.status }).from(generations).where(eq(generations.id, w.first));
      if (first?.status === "succeeded") await releaseDependents(w.first);
      else if (!first || first.status === "failed") await markFailed(w.id, dep.failMessage);
    }
  }

  if (running.length || stuck.length) {
    console.info(`[worker] recovery: resumed ${running.length}, failed ${stuck.length} stuck`);
  }
}

const worker = new Worker(
  QUEUE_NAME,
  async (job) => {
    await refreshSecrets(); // picks up keys saved on the Keys page within ~15 s
    if (job.name === "submit") return handleSubmit(job as Job<SubmitJob>);
    if (job.name === "poll") return handlePoll(job as Job<PollJob>);
    throw new Error(`Unknown job type: ${job.name}`);
  },
  { connection: redisConnection(), concurrency: 5 },
);

worker.on("ready", () => console.info("[worker] ready"));
worker.on("failed", async (job, err) => {
  console.error(`[worker] job ${job?.id} error: ${withCause(err)}`);
  if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
    await markFailed((job.data as SubmitJob).generationId, `${job.name} failed: ${withCause(err)}`);
  }
});

recover().catch((e) => console.error("[worker] recovery failed", e));

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    await worker.close();
    process.exit(0);
  });
}
