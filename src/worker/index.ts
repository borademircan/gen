import "dotenv/config";
import { createHash } from "node:crypto";
import { Worker, type Job } from "bullmq";
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Generation, Model } from "@/db/schema";
import { env } from "@/lib/env";
import { IMAGE_SIZES, imageCostMicros, MICROS, tokenCostMicros, type ImageSize } from "@/lib/pricing";
import { getProvider, type ProviderResult } from "@/lib/providers";
import { enqueuePoll, QUEUE_NAME, redisConnection, type PollJob, type SubmitJob } from "@/lib/queue";
import { zipSync } from "fflate";
import { loadAllPhotos, loadReferenceImages } from "@/lib/characters";
import { uploadToFal } from "@/lib/providers/fal";
import { sealPanoramaSeam } from "@/lib/panorama";
import { needsRehost, singleLayoutLora } from "@/lib/loras";
import { refreshSecrets, secret } from "@/lib/secrets";
import { audioDurationSeconds } from "@/lib/audio";
import { levelSpeech } from "@/lib/loudness";
import { imageDimensions, imageTypeOf } from "@/lib/image-size";
import type { ImageInputs, StartImage, TalkInputs, TrainingInputs, TtsInputs, VideoInputs } from "@/lib/providers/types";
import { deleteObject, extForContentType, putObject, readObject } from "@/lib/storage";
import { startSocial } from "@/lib/social/runner";
import { startStats } from "@/lib/social/stats";
import { startAbTests } from "@/lib/ab-tests";
import { hasUnfilledWaits, pendingWaits, releaseFrom, waitersOf } from "@/lib/waits";
import { notifyGeneration } from "@/lib/notifications";

const { generations, models, assets, spendLedger, characters } = schema;

// How long a job may stay pending at the provider before we give up, from when it was submitted.
// Video and talking clips get an hour: providers (fal's HeyGen queue, for one) sometimes take far
// longer than usual, and giving up early loses a result the provider still finishes and charges for.
const MAX_WAIT_MS: Record<string, number> = { train: 60 * 60_000, video: 60 * 60_000, lipsync: 60 * 60_000 };
const DEFAULT_MAX_WAIT_MS = 20 * 60_000;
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
  const changed = await db()
    .update(generations)
    .set({ status: "failed", error: error.slice(0, 1000), completedAt: new Date() })
    .where(and(eq(generations.id, id), inArray(generations.status, ["queued", "running", "finalizing"])))
    .returning({ id: generations.id });
  if (!changed.length) return;
  console.warn(`[worker] ${id} failed: ${error}`);
  await notifyGeneration(id);
  // Jobs waiting on this one's output can't go ahead (and aren't charged); nor can theirs.
  for (const w of await waitersOf(id)) await markFailed(w.generationId, w.failMessage);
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
  if (res.costMicros != null) return res.costMicros;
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
  const blocked = (res.blocked ?? 0) * imageCostMicros(model.pricing, fw, fh, 1); // billed though blacked out
  return res.outputs.reduce((sum, o) => sum + imageCostMicros(model.pricing, o.width ?? fw, o.height ?? fh, 1), blocked);
}

async function loadStartImage(gen: Generation): Promise<StartImage | undefined> {
  // A video's first frame, or a talking clip's face.
  const id = (gen.inputs as VideoInputs).startAssetId ?? (gen.inputs as TalkInputs).imageAssetId;
  if (!id) return undefined;
  const [asset] = await db().select().from(assets).where(eq(assets.id, id));
  if (!asset || asset.type !== "image") throw new Error("Start image not found");
  return { data: await readObject(asset.storageKey), contentType: asset.contentType };
}

async function loadEndImage(gen: Generation): Promise<StartImage | undefined> {
  const id = (gen.inputs as VideoInputs).endAssetId;
  if (!id) return undefined;
  const [asset] = await db().select().from(assets).where(eq(assets.id, id));
  if (!asset || asset.type !== "image") throw new Error("End image not found");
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

/** Inpainting: the painted mask that goes with the one input image. */
async function loadMask(gen: Generation): Promise<StartImage | undefined> {
  const id = (gen.inputs as ImageInputs).maskAssetId;
  if (gen.kind !== "image" || !id) return undefined;
  const [asset] = await db().select().from(assets).where(eq(assets.id, id));
  if (!asset || asset.type !== "image") throw new Error("The painted mask is missing");
  return { data: await readObject(asset.storageKey), contentType: asset.contentType };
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

const MAX_LORA_BYTES = 1536 * 1024 * 1024; // FLUX LoRAs are usually 20–600 MB
const LORA_CACHE_DAYS = 30;
let loraCache: ReturnType<typeof redisConnection> | undefined;

/** fal re-host of a Civitai LoRA: reused while the link still answers, else downloaded again. */
async function rehostedLora(url: string): Promise<string> {
  loraCache ??= redisConnection();
  // v2: copies are cleaned to one key layout first (see singleLayoutLora), so older raw copies aren't reused.
  const key = `lora:fal:v2:${createHash("sha1").update(url).digest("hex")}`;
  const cached = await loraCache.get(key);
  if (cached) {
    const ok = await fetch(cached, { method: "HEAD", signal: AbortSignal.timeout(15_000) })
      .then((r) => r.ok)
      .catch(() => false);
    if (ok) return cached;
  }
  const token = secret("CIVITAI_API_TOKEN");
  const res = await fetch(url, { headers: token ? { authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(10 * 60_000) });
  const type = res.headers.get("content-type") ?? "";
  if (res.status === 401 || res.status === 403 || type.includes("text/html")) {
    throw new Error(
      token ? "Civitai refused the download (the LoRA may be removed or limited to some accounts)" : "Civitai needs an account to download this LoRA. Add a Civitai API key in Settings.",
    );
  }
  if (!res.ok) throw new Error(`Civitai download failed: HTTP ${res.status}`);
  if (Number(res.headers.get("content-length") ?? 0) > MAX_LORA_BYTES) throw new Error("That LoRA file is too large (over 1.5 GB)");
  const raw = Buffer.from(await res.arrayBuffer());
  if (raw.length > MAX_LORA_BYTES) throw new Error("That LoRA file is too large (over 1.5 GB)");
  const { data, kept, dropped } = singleLayoutLora(raw);
  if (kept) console.info(`[worker] ${url} mixed several LoRA layouts: kept ${kept}, dropped ${dropped.join(", ")} (${Math.round(raw.length / 1048576)} → ${Math.round(data.length / 1048576)} MB)`);
  const name = `civitai-${new URL(url).pathname.split("/").pop() ?? "lora"}.safetensors`;
  const hosted = await uploadToFal({ data, contentType: "application/octet-stream" }, name);
  await loraCache.set(key, hosted, "EX", LORA_CACHE_DAYS * 86_400);
  console.info(`[worker] re-hosted Civitai LoRA ${url} (${Math.round(data.length / 1048576)} MB)`);
  return hosted;
}

/**
 * Inputs as sent to the provider: Civitai LoRA links swapped for fal-hosted copies. The stored
 * inputs keep the Civitai link, so a re-run works after the fal copy expires.
 */
async function withHostedLoras(inputs: Generation["inputs"]): Promise<Generation["inputs"]> {
  const extras = (inputs as ImageInputs).extraLoras;
  if (!extras?.some((l) => needsRehost(l.url))) return inputs;
  const resolved = await Promise.all(extras.map(async (l) => (needsRehost(l.url) ? { ...l, url: await rehostedLora(l.url) } : l)));
  return { ...inputs, extraLoras: resolved };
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
    await notifyGeneration(gen.id);
  } catch (e) {
    await markFailed(gen.id, `Storing the trained weights failed: ${msg(e)}`);
  }
}

async function handleSubmit(job: Job<SubmitJob>) {
  const row = await load(job.data.generationId);
  if (!row || row.gen.status !== "queued") return;
  const { gen, model } = row;
  if (await hasUnfilledWaits(gen.id)) return; // started once the jobs it waits on are done
  const provider = getProvider(model.provider);
  // Replicate fetches the same fal-hosted weights, so a stale link is re-uploaded for it too.
  if ((model.provider === "fal" || model.provider === "replicate") && (gen.inputs as ImageInputs).loraUrl) await ensureLoraUrl(gen);
  if (!provider.configured()) {
    // The key may have just been saved on the Keys page; re-read before giving up.
    await refreshSecrets(true);
  }
  if (!provider.configured()) {
    await markFailed(gen.id, `No ${provider.name} API key is set. An owner can add one in Settings.`);
    return;
  }
  const inputs = model.kind === "image" ? await withHostedLoras(gen.inputs) : gen.inputs;
  const { jobId } = await provider.submit(model, inputs, {
    webhookUrl: webhookUrlFor(model.provider),
    endUserId: createHash("sha256").update(gen.userId).digest("hex"),
    startImage: await loadStartImage(gen),
    endImage: await loadEndImage(gen),
    audio: (await loadAudioTrack(gen))?.file,
    referenceImages:
      (gen.inputs as ImageInputs).characterId && model.capabilities.supportsReferences
        ? await loadReferenceImages((gen.inputs as ImageInputs).characterId!, model.capabilities.maxReferences ?? 4)
        : await loadInputImages(gen),
    trainingArchive: gen.kind === "train" ? await trainingZip(gen) : undefined,
    mask: await loadMask(gen),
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
    // Shown on the job's tile while it waits (queued at the provider, place in line, or being made).
    const progress = result.progress ?? null;
    if (progress && JSON.stringify(progress) !== JSON.stringify(gen.inputs.providerProgress ?? null)) {
      await db()
        .update(generations)
        .set({ inputs: sql`${generations.inputs} || ${JSON.stringify({ providerProgress: progress })}::jsonb` })
        .where(and(eq(generations.id, gen.id), eq(generations.status, "running")));
    }
    const attempt = job.data.attempt;
    const waited = Date.now() - (gen.startedAt ?? gen.createdAt).getTime();
    if (waited >= (MAX_WAIT_MS[gen.kind] ?? DEFAULT_MAX_WAIT_MS)) await markFailed(gen.id, `Timed out: ${model.name} was still working after ${Math.round(waited / 60_000)} minutes`);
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

  if (!outputs.length && res.blocked) {
    const n = res.blocked;
    await markFailed(
      gen.id,
      `fal's safety filter blocked ${n === 1 ? "the image" : `all ${n} images`} (it judged the prompt or the result too explicit) and returned ${n === 1 ? "it" : "them"} blacked out. fal still charges for blocked images. Rewrite the prompt and run again.`,
    );
    return;
  }
  if (res.blocked) console.warn(`[worker] ${gen.id}: fal's safety filter blocked ${res.blocked} of ${res.blocked + outputs.length} images`);

  try {
    for (const [i, o] of outputs.entries()) {
      let data = o.data ?? (await download(o.url!));
      const lora = model.capabilities.builtInLora;
      if (model.capabilities.panorama && lora && o.contentType.startsWith("image/")) {
        // Join the left and right edges; if that step fails, keep the image as it came.
        const p = (gen.inputs as ImageInputs).prompt;
        const prompt = p.toLowerCase().includes(lora.trigger) ? p : `${lora.trigger}, ${p}`;
        data = await sealPanoramaSeam(data, { prompt, lora }).then(
          (s) => s.data,
          (e: unknown) => (console.warn(`[worker] ${gen.id}: couldn't seal the panorama's seam: ${msg(e)}`), data),
        );
      }
      // Trust the bytes over the provider's label (fal calls some PNGs JPEG).
      const contentType = (o.contentType.startsWith("image/") && imageTypeOf(data)) || o.contentType;
      const key = `generations/${gen.id}/${i}.${extForContentType(contentType)}`;
      const isAudio = o.contentType.startsWith("audio/");
      // Speech is saved at a normal level; music is left as it was mixed.
      const speech = isAudio && gen.kind === "tts" && !gen.inputs.music;
      await putObject(key, speech ? await levelSpeech(data, contentType) : data, contentType);
      const isText = o.contentType.startsWith("text/");
      // Speech outputs carry no length, so measure it (talking clips are billed by it).
      const measured = isAudio && o.durationS == null ? audioDurationSeconds(data, o.contentType) : null;
      // Images are measured from the file: the size asked for isn't always the size made (inpainting needs the real one).
      const dims = contentType.startsWith("image/") ? imageDimensions(data, contentType) : null;
      await db().insert(assets).values({
        generationId: gen.id,
        type: contentType.startsWith("video/") ? "video" : isAudio ? "audio" : isText ? "text" : "image",
        storageKey: key,
        contentType: contentType,
        width: isAudio || isText ? null : (dims?.width ?? o.width ?? fw),
        height: isAudio || isText ? null : (dims?.height ?? o.height ?? fh),
        durationS: o.durationS ?? (measured != null ? Math.ceil(measured) : (gen.kind === "lipsync" ? talkSeconds : null)),
      });
    }
    // Files kept with the job but not shown (an animation's editable source); deleted with it.
    const sourceFiles: string[] = [];
    for (const f of res.files ?? []) {
      const key = `generations/${gen.id}/source/${f.name}`;
      await putObject(key, f.data, f.contentType);
      sourceFiles.push(key);
    }
    // Text (Read image) is also kept on the job, so the canvas and library can show it directly.
    const text = outputs[0]?.contentType.startsWith("text/") && outputs[0].data ? outputs[0].data.toString("utf8") : null;
    const extra = { ...(text != null ? { outputText: text } : {}), ...(res.meta ?? {}), ...(sourceFiles.length ? { sourceFiles } : {}) };
    await db()
      .update(generations)
      .set({ status: "succeeded", completedAt: new Date(), ...(Object.keys(extra).length ? { inputs: { ...gen.inputs, ...extra } } : {}) })
      .where(eq(generations.id, gen.id));
    await releaseFrom(gen.id, markFailed);
    console.info(`[worker] ${gen.id} succeeded: ${outputs.length} output(s), cost ${costMicros} micro-USD`);
    await notifyGeneration(gen.id);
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

  // Chained jobs whose inputs finished (or failed) while the worker was down.
  const waiting = await pendingWaits();
  for (const source of new Set(waiting.map((w) => w.sourceGenerationId))) {
    const [first] = await db().select({ status: generations.status }).from(generations).where(eq(generations.id, source));
    if (first?.status === "succeeded") await releaseFrom(source, markFailed);
    else if (!first || first.status === "failed") {
      for (const w of waiting.filter((x) => x.sourceGenerationId === source)) await markFailed(w.generationId, w.failMessage);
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
const stopSocial = startSocial();
const stopStats = startStats();
const stopAbTests = startAbTests();

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    await Promise.all([worker.close(), stopSocial(), stopStats(), stopAbTests()]);
    process.exit(0);
  });
}
