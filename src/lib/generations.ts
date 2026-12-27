import { and, desc, eq, gte, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { estimateSpeechSeconds } from "@/lib/audio";
import { EDITABLE_ANIMATION_MODELS } from "@/lib/animation/source";
import { z } from "zod";
import { db, schema } from "@/db";
import type { Generation, Model, User } from "@/db/schema";
import { isDryRun, reserveAndCreateGeneration } from "@/lib/budget";
import { characterSnapshot, getCharacter } from "@/lib/characters";
import { refreshSecrets, secret } from "@/lib/secrets";
import { estimateImageMicros, estimateVideoMicros, formatUsd, IMAGE_SIZES, imageCostMicros, MICROS, SUNO_EST_MICROS, type ImageSize } from "@/lib/pricing";
import { getProvider } from "@/lib/providers";
import { checkLoraUrl } from "@/lib/loras";
import { EXTRA_LORA_SCALE, LORA_SCALE } from "@/lib/providers/types";
import { withLiveVoices } from "@/lib/providers/elevenlabs";
import { enqueueSubmit } from "@/lib/queue";
import { imageDimensions } from "@/lib/image-size";
import { seenBy, type Viewer } from "@/lib/visible";
import { OUTPAINT_SHAPES, type OutpaintShape } from "@/lib/outpaint-shape";
import { deleteObject, publicUrl, readObject } from "@/lib/storage";
import { addWaits, waitersOf, type Wait } from "@/lib/waits";

const { generations, models, assets, users, folderGenerations } = schema;

/** Bad request input; the message is shown to the user. */
export class InputError extends Error {}

export const TERMINAL_STATUSES = ["succeeded", "failed"] as const;

/** Formats every video provider here accepts as a first frame. */
export const START_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

const prompt = z.string().trim().min(1, "Write a prompt").max(2000, "Prompt is too long (2000 characters max)");
/** When text is still on its way (a Read image node that hasn't run yet), the prompt may start out empty. */
const openPrompt = z.string().trim().max(2000, "Prompt is too long (2000 characters max)");

// ---------- Models ----------

/** Enabled models of a kind whose provider is configured on this server. */
/** Models on offer. Edit-only and inpainting models are left out (they need an image or a painted mask; Edit image uses them) unless asked for. */
export async function listModels(kind: Model["kind"], opts: { withInpaint?: boolean } = {}): Promise<Model[]> {
  await refreshSecrets(); // a provider counts as set up once its key is saved
  const rows = await db()
    .select()
    .from(models)
    .where(and(eq(models.kind, kind), eq(models.enabled, true)))
    .orderBy(models.sortOrder);
  return Promise.all(
    rows
      .filter((m) => !m.capabilities.hidden && getProvider(m.provider).configured() && (opts.withInpaint || (!m.capabilities.requiresMask && !m.capabilities.editOnly)))
      .map(withLiveVoices),
  );
}

async function loadModel(id: string, kind: Model["kind"]): Promise<Model> {
  await refreshSecrets();
  const [model] = await db()
    .select()
    .from(models)
    .where(and(eq(models.id, id), eq(models.enabled, true), eq(models.kind, kind)));
  // Hidden models (Studio's render) are only started by their own feature.
  if (!model || model.capabilities.hidden) throw new InputError("Unknown model");
  if (!getProvider(model.provider).configured()) {
    throw new InputError(`${model.name} isn't set up on this server (missing API key).`);
  }
  return withLiveVoices(model);
}

export async function enqueueOrRelease(gen: Generation) {
  if (isDryRun()) return; // a quote: nothing was created
  try {
    await enqueueSubmit(gen.id);
  } catch (err) {
    // Release the reservation if the job never made it to the queue.
    await db()
      .update(generations)
      .set({ status: "failed", error: "Could not queue the job", completedAt: new Date() })
      .where(eq(generations.id, gen.id));
    throw err;
  }
}

// ---------- Images ----------

const imageInput = z.object({
  modelId: z.string().min(1),
  prompt,
  imageSize: z.enum(Object.keys(IMAGE_SIZES) as [ImageSize, ...ImageSize[]]).nullish(),
  aspectRatio: z.string().nullish(),
  numImages: z.number().int().min(1).max(4),
  characterId: z.string().uuid().nullish(),
  /** Images to edit or combine (one-click apps); sent to the model's edit endpoint. */
  inputImageAssetIds: z.array(z.string().uuid()).max(4).nullish(),
  /** Inpainting: the painted mask (stored by createMaskUpload) for the one input image. */
  maskAssetId: z.string().uuid().nullish(),
  /** Likeness strength for a trained LoRA (1 = as trained). */
  loraScale: z.number().min(LORA_SCALE.min, `Likeness strength must be at least ${LORA_SCALE.min}`).max(LORA_SCALE.max, `Likeness strength must be at most ${LORA_SCALE.max}`).nullish(),
  /** LoRAs from Civitai / Hugging Face (canvas LoRA nodes). */
  extraLoras: z
    .array(
      z.object({
        url: z.string().max(2000).refine((u) => !checkLoraUrl(u), "A LoRA link must be an https:// Civitai, Hugging Face or .safetensors link"),
        scale: z.number().min(EXTRA_LORA_SCALE.min, `LoRA strength must be at least ${EXTRA_LORA_SCALE.min}`).max(EXTRA_LORA_SCALE.max, `LoRA strength must be at most ${EXTRA_LORA_SCALE.max}`),
        name: z.string().max(200).nullish(),
        triggerWords: z.string().max(500).nullish(),
      }),
    )
    .max(4, "Use at most 4 LoRAs")
    .nullish(),
});

/** Extra fields stored on a generation (e.g. which app run or canvas node made it). */
type Meta = Record<string, string | number | null>;

/** An input that is another job's output, not ready yet (the job waits for it). */
export type PendingOutput = { sourceGenerationId: string; outputIndex?: number; failMessage?: string };

/** Waits that add other jobs' text (Read image) to this job's prompt, in order, once it's written. */
function promptWaits(pending: PendingOutput[] | undefined): Wait[] {
  return (pending ?? []).map((p, i) => ({
    slot: `promptText.${i}`,
    sourceGenerationId: p.sourceGenerationId,
    outputIndex: p.outputIndex,
    failMessage: p.failMessage ?? "The text for this prompt wasn't written, so this step didn't run",
  }));
}

export async function createImageGeneration(
  user: User,
  raw: unknown,
  /**
   * pendingImages: input images still being made; they follow the ones in inputImageAssetIds.
   * pendingPrompt: text still being written (Read image); it's added to the prompt when ready.
   */
  opts: { parentId?: string; enqueue?: boolean; meta?: Meta; pendingImages?: PendingOutput[]; pendingPrompt?: PendingOutput[] } = {},
) {
  const parsed = (opts.pendingPrompt?.length ? imageInput.extend({ prompt: openPrompt }) : imageInput).safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const { modelId, prompt, imageSize, aspectRatio, numImages, characterId } = parsed.data;
  const inputImageAssetIds = parsed.data.inputImageAssetIds ?? [];
  const pending = opts.pendingImages ?? [];
  const imageCount = inputImageAssetIds.length + pending.length;
  const model = await loadModel(modelId, "image");
  const caps = model.capabilities;
  if (imageCount > 4) throw new InputError("Use at most 4 input images");
  if (caps.requiresMask) return createInpaint(user, model, parsed.data, opts);
  if (caps.editOnly) {
    if (inputImageAssetIds.length !== 1 || pending.length) throw new InputError(`${model.name} edits one library image`);
    const [img] = await db().select().from(assets).where(eq(assets.id, inputImageAssetIds[0]));
    if (!img || img.type !== "image" || !START_IMAGE_TYPES.includes(img.contentType)) throw new InputError("Pick a PNG, JPEG or WebP image from the library");
    const gen = await reserveAndCreateGeneration({
      userId: user.id,
      model,
      kind: "image",
      inputs: { prompt, numImages: 1, inputImageAssetIds, ...opts.meta },
      estCostMicros: estimateImageMicros(model.pricing, null, 1),
      parentId: opts.parentId,
    });
    if (opts.enqueue !== false) await enqueueOrRelease(gen);
    return gen;
  }
  if (parsed.data.maskAssetId) throw new InputError(`${model.name} can't inpaint. Use Edit image on the picture instead.`);
  if (imageCount) {
    if (!caps.supportsReferences) throw new InputError(`${model.name} can't edit images`);
    if (characterId) throw new InputError("Use either a character or input images, not both");
  }
  if (inputImageAssetIds.length) {
    const found = await db().select().from(assets).where(inArray(assets.id, inputImageAssetIds));
    if (found.length !== new Set(inputImageAssetIds).size || found.some((a) => a.type !== "image" || !START_IMAGE_TYPES.includes(a.contentType))) {
      throw new InputError("Input images must be PNG, JPEG or WebP images from the library");
    }
  }
  // "auto" (keep the input's shape) is only valid on edit endpoints, i.e. with input images.
  const autoAspect = aspectRatio === "auto" && imageCount > 0;
  const extraLoras = parsed.data.extraLoras ?? [];
  if (extraLoras.length) {
    if (!caps.supportsLora) throw new InputError(`${model.name} can't use LoRAs. Pick a "FLUX + character LoRA" model.`);
    // fal's FLUX LoRA endpoint stacks several; Replicate's takes two in all (main + extra).
    const max = model.provider === "replicate" ? 2 : 4;
    const total = extraLoras.length + (characterId ? 1 : 0);
    if (total > max) throw new InputError(`${model.name} takes at most ${max} LoRAs in all${characterId ? ", the character's included" : ""}`);
  }
  if (caps.requiresLora && !characterId && !extraLoras.length) {
    throw new InputError(`${model.name} needs a character with a trained LoRA, or a LoRA node`);
  }
  if (characterId && !caps.supportsReferences && !caps.supportsLora) {
    throw new InputError(`${model.name} can't use a character. Pick a model that takes reference photos (Nano Banana).`);
  }
  let character: Record<string, unknown> = characterId ? await characterSnapshot(user, characterId) : {};
  if (characterId && caps.supportsLora) {
    const c = await getCharacter(user, characterId);
    if (!c?.loraUrl || !c.triggerWord) {
      throw new InputError(`${c?.name ?? "This character"} has no trained LoRA yet. Train one on the character page, or use Nano Banana.`);
    }
    const loraScale = parsed.data.loraScale ?? 1;
    character = { ...character, loraUrl: c.loraUrl, triggerWord: c.triggerWord, loraSubject: c.subject ?? null, ...(loraScale !== 1 ? { loraScale } : {}) };
  }

  // Each model takes either a size preset (FLUX) or an aspect ratio (Nano Banana).
  let inputs: Record<string, unknown>;
  if (caps.aspectRatios) {
    if (!aspectRatio || (!autoAspect && !caps.aspectRatios.includes(aspectRatio))) {
      throw new InputError("Pick an aspect ratio this model supports");
    }
    inputs = { prompt, aspectRatio, numImages };
  } else {
    if (!imageSize || (caps.imageSizes && !caps.imageSizes.includes(imageSize))) {
      throw new InputError("That size isn't supported by this model");
    }
    inputs = { prompt, imageSize, numImages };
  }
  if (numImages > (caps.maxImages ?? 4)) throw new InputError(`This model makes at most ${caps.maxImages} images at once`);
  // Pending images get placeholder slots after the known ones, filled in as their jobs finish.
  const imageSlots = [...inputImageAssetIds, ...pending.map(() => null)];
  inputs = {
    ...inputs,
    ...character,
    ...(extraLoras.length ? { extraLoras } : {}),
    ...(imageCount ? { inputImageAssetIds: imageSlots } : {}),
    ...opts.meta,
  };

  const gen = await reserveAndCreateGeneration({
    userId: user.id,
    model,
    kind: "image",
    inputs,
    estCostMicros: estimateImageMicros(model.pricing, (inputs.imageSize as ImageSize) ?? null, numImages),
    parentId: opts.parentId,
  });
  const waits: Wait[] = pending.map((p, i) => ({
    slot: `inputImageAssetIds.${inputImageAssetIds.length + i}`,
    sourceGenerationId: p.sourceGenerationId,
    outputIndex: p.outputIndex,
    failMessage: p.failMessage ?? "An input image failed, so this image wasn't made",
  }));
  waits.push(...promptWaits(opts.pendingPrompt));
  await addWaits(gen.id, waits);
  if (opts.enqueue !== false && !waits.length) await enqueueOrRelease(gen);
  return gen;
}

/** Inpainting: one library image, a painted mask the same size, and what to draw in the painted part. */
async function createInpaint(
  user: User,
  model: Model,
  data: z.infer<typeof imageInput>,
  opts: { parentId?: string; enqueue?: boolean; meta?: Meta },
) {
  const [imageId] = data.inputImageAssetIds ?? [];
  if (!imageId || (data.inputImageAssetIds ?? []).length !== 1 || !data.maskAssetId) {
    throw new InputError("Inpainting needs one image and a painted area");
  }
  const found = await db().select().from(assets).where(inArray(assets.id, [imageId, data.maskAssetId]));
  const image = found.find((a) => a.id === imageId);
  const mask = found.find((a) => a.id === data.maskAssetId);
  if (!image || image.type !== "image" || !START_IMAGE_TYPES.includes(image.contentType)) throw new InputError("Pick a PNG, JPEG or WebP image from the library");
  if (!mask || !mask.storageKey.startsWith("masks/")) throw new InputError("Paint the area to change first");
  // Measured from the file: older results recorded the size asked for, not always the size made.
  const size = imageDimensions(await readObject(image.storageKey), image.contentType);
  if (!size) throw new InputError("Couldn't read that image's size");
  if (mask.width !== size.width || mask.height !== size.height) {
    throw new InputError(`The painted area (${mask.width}×${mask.height}) doesn't match the image (${size.width}×${size.height}). Reload the page and paint again.`);
  }
  const gen = await reserveAndCreateGeneration({
    userId: user.id,
    model,
    kind: "image",
    inputs: { prompt: data.prompt, numImages: 1, inputImageAssetIds: [imageId], maskAssetId: mask.id, ...opts.meta },
    // Billed per started megapixel of the image (the output keeps its size).
    estCostMicros: imageCostMicros(model.pricing, size.width, size.height, 1),
    parentId: opts.parentId,
  });
  if (opts.enqueue !== false) await enqueueOrRelease(gen);
  return gen;
}

// ---------- Image edits (Edit image page) ----------

const imageEditInput = z
  .object({
    /** Which image of the result to change. */
    assetId: z.string().uuid(),
    mode: z.enum(["revise", "inpaint", "upscale", "remove-background", "outpaint", "faceswap"]),
    /** Required for revise and inpaint; an optional note for outpaint and face swap; unused by the one-step tools. */
    instruction: z.string().trim().max(2000, "That's too long (2000 characters max)").default(""),
    /** The model that redraws the whole image (revise), the painted area (inpaint, outpaint) or swaps the face. */
    modelId: z.string().nullish(),
    /** Inpaint: the painted mask. */
    maskAssetId: z.string().uuid().nullish(),
    /** Outpaint: the shape to extend the image to. */
    shape: z.enum(Object.keys(OUTPAINT_SHAPES) as [OutpaintShape, ...OutpaintShape[]]).nullish(),
    /** Face swap: the image whose face goes onto this one. */
    faceAssetId: z.string().uuid().nullish(),
  })
  .refine((d) => !["revise", "inpaint"].includes(d.mode) || d.instruction.length > 0, { message: "Describe the change", path: ["instruction"] });

/** Models that inpaint (FLUX Fill on fal, FLUX Fill on Replicate), those whose key is set. */
export async function inpaintModels(): Promise<Model[]> {
  return (await listModels("image", { withInpaint: true })).filter((m) => m.capabilities.requiresMask);
}

/** Models that can redraw a whole image from an instruction: Nano Banana's edit endpoints, Kontext, Seedream. */
export async function reviseModels(): Promise<Model[]> {
  return (await listModels("image", { withInpaint: true })).filter(
    (m) => !m.capabilities.tool && (m.capabilities.editOnly || (m.capabilities.supportsReferences && m.capabilities.aspectRatios)),
  );
}

/** The one-step tools on Edit image (upscale, remove background), those whose key is set. */
export async function toolModels(tool: NonNullable<Model["capabilities"]["tool"]>): Promise<Model[]> {
  return (await listModels("image", { withInpaint: true })).filter((m) => m.capabilities.tool === tool);
}

/** Face swap: models that take two images and an instruction (Nano Banana's edit endpoints). */
export async function faceSwapModels(): Promise<Model[]> {
  return (await reviseModels()).filter((m) => m.capabilities.supportsReferences && m.capabilities.aspectRatios && (m.capabilities.maxReferences ?? 1) >= 2);
}

/** Everything the Edit image page offers, priced for display (both the result's and the upload's editor). */
export async function imageEditorOptions() {
  const [revise, inpaint, face, upscale, cutout] = await Promise.all([
    reviseModels(),
    inpaintModels(),
    faceSwapModels(),
    toolModels("upscale"),
    toolModels("remove-background"),
  ]);
  const priced = (list: Model[]) => list.map((m) => ({ id: m.id, name: m.name, price: formatUsd(estimateImageMicros(m.pricing, null, 1)) }));
  return {
    reviseModels: priced(revise),
    inpaintModels: inpaint.map((m) => ({ id: m.id, name: m.name, usd: m.pricing.usd, perMegapixel: m.pricing.unit === "megapixel" })),
    faceSwapModels: priced(face),
    upscaleModels: priced(upscale),
    removeBackgroundModels: priced(cutout),
  };
}

const FACE_SWAP_PROMPT =
  "Put the face from the second image onto the person in the first image. Keep everything else from the first image exactly as it is: " +
  "pose, head angle, expression, hair, skin tone matching the body, clothing, lighting and background. Only the face's identity changes.";

/**
 * A new version of one image of a finished image result: either redrawn as a whole to an
 * instruction (revise), or only where the mask was painted (inpaint). Charged like a new image.
 */
async function createImageEdit(user: User, src: Generation, raw: unknown) {
  const parsed = imageEditInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  if (src.status !== "succeeded") throw new InputError("Wait until the image has finished before editing it.");
  const [asset] = await db().select().from(assets).where(and(eq(assets.id, parsed.data.assetId), eq(assets.generationId, src.id)));
  if (!asset || asset.type !== "image") throw new InputError("That image isn't part of this result");
  return startImageEdit(user, asset.id, parsed.data, src.id);
}

/**
 * An uploaded image that can be edited: a PNG, JPEG or WebP someone uploaded, not part of a result,
 * and not a painted mask, a character's reference photo or someone else's private upload.
 */
export async function getEditableUpload(viewer: Viewer, assetId: string) {
  if (!z.string().uuid().safeParse(assetId).success) return null;
  const [a] = await db().select().from(assets).where(and(eq(assets.id, assetId), seenBy(assets.privateTo, viewer)));
  if (!a || a.generationId || a.type !== "image" || !START_IMAGE_TYPES.includes(a.contentType) || !a.storageKey.startsWith("uploads/")) return null;
  return a;
}

/** Edit image page, started from an uploaded image: the versions are ordinary results in the library. */
export async function createUploadEdit(user: User, assetId: string, raw: unknown) {
  const parsed = imageEditInput.safeParse({ ...(raw && typeof raw === "object" ? raw : {}), assetId });
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const asset = await getEditableUpload(user, assetId);
  if (!asset) throw new InputError("That uploaded image can't be edited");
  return startImageEdit(user, asset.id, parsed.data);
}

/** Revise, inpaint, extend, swap a face, upscale or cut out one image; the new result records which image it was made from. */
async function startImageEdit(user: User, assetId: string, d: z.infer<typeof imageEditInput>, parentId?: string) {
  const opts = { parentId, meta: { revisionOf: assetId } };
  if (d.mode === "upscale" || d.mode === "remove-background") {
    const models = await toolModels(d.mode);
    const model = models.find((m) => m.id === d.modelId) ?? models[0];
    if (!model) throw new InputError(`${d.mode === "upscale" ? "Upscaling" : "Removing the background"} needs a fal key. Add one in Settings.`);
    const prompt = d.mode === "upscale" ? "Upscaled" : "Background removed";
    return createImageGeneration(user, { modelId: model.id, prompt, numImages: 1, inputImageAssetIds: [assetId] }, opts);
  }
  if (d.mode === "outpaint") {
    if (!d.shape) throw new InputError("Pick a shape to extend the image to");
    const models = await inpaintModels();
    const model = models.find((m) => m.id === d.modelId) ?? models[0];
    if (!model) throw new InputError("Extending an image needs a fal or Replicate key. Add one in Settings.");
    const [image] = await db().select().from(assets).where(eq(assets.id, assetId));
    if (!image || image.type !== "image") throw new InputError("That image can't be found");
    const { prepareOutpaint } = await import("@/lib/outpaint");
    const prepared = await prepareOutpaint(user, image, d.shape);
    const prompt = d.instruction || "Continue the picture naturally beyond its edges, matching its style, lighting and perspective.";
    return createImageGeneration(
      user,
      { modelId: model.id, prompt, numImages: 1, inputImageAssetIds: [prepared.imageAssetId], maskAssetId: prepared.maskAssetId },
      { parentId, meta: { revisionOf: assetId, outpaint: d.shape } },
    );
  }
  if (d.mode === "faceswap") {
    if (!d.faceAssetId) throw new InputError("Pick the face to use");
    if (d.faceAssetId === assetId) throw new InputError("Pick a different image for the face");
    const models = await faceSwapModels();
    const model = models.find((m) => m.id === d.modelId) ?? models[0];
    if (!model) throw new InputError("Face swap needs a fal key (Nano Banana). Add one in Settings.");
    const prompt = d.instruction ? `${FACE_SWAP_PROMPT} ${d.instruction}` : FACE_SWAP_PROMPT;
    return createImageGeneration(user, { modelId: model.id, prompt, aspectRatio: "auto", numImages: 1, inputImageAssetIds: [assetId, d.faceAssetId] }, opts);
  }
  if (d.mode === "inpaint") {
    const models = await inpaintModels();
    const model = models.find((m) => m.id === d.modelId) ?? models[0];
    if (!model) throw new InputError("Inpainting needs a fal or Replicate key. Add one in Settings.");
    return createImageGeneration(user, { modelId: model.id, prompt: d.instruction, numImages: 1, inputImageAssetIds: [assetId], maskAssetId: d.maskAssetId }, opts);
  }
  const models = await reviseModels();
  const model = models.find((m) => m.id === d.modelId) ?? models[0];
  if (!model) throw new InputError("Revising needs a fal key. Add one in Settings.");
  return createImageGeneration(
    user,
    { modelId: model.id, prompt: d.instruction, ...(model.capabilities.editOnly ? {} : { aspectRatio: "auto" }), numImages: 1, inputImageAssetIds: [assetId] },
    opts,
  );
}

/** Edit page: a new version of an animation (scene change) or of an image (revise / inpaint). */
export async function createEdit(user: User, sourceId: string, raw: unknown) {
  if (!z.string().uuid().safeParse(sourceId).success) throw new InputError("Not found");
  const [src] = await db().select().from(generations).where(eq(generations.id, sourceId));
  if (!src) throw new InputError("Not found");
  if (src.kind === "image") return createImageEdit(user, src, raw);
  return createAnimationEdit(user, sourceId, raw);
}

/**
 * The image model used to draw a character's keyframe for character videos: the LoRA model
 * when the character has trained weights, otherwise the cheapest reference-photo model.
 */
export async function keyframeModel(opts: { hasLora?: boolean } = {}): Promise<Model | null> {
  const models = await listModels("image");
  if (opts.hasLora) {
    const lora = models.find((m) => m.capabilities.supportsLora);
    if (lora) return lora;
  }
  const ref = models.filter((m) => m.capabilities.supportsReferences && m.capabilities.aspectRatios);
  return ref.find((m) => m.tier === "budget") ?? ref[0] ?? null;
}

// Video aspect ratio → FLUX image_size preset, for LoRA keyframes.
const RATIO_TO_IMAGE_SIZE: Record<string, ImageSize> = {
  "16:9": "landscape_16_9",
  "21:9": "landscape_16_9",
  "4:3": "landscape_4_3",
  "1:1": "square_hd",
  "3:4": "portrait_4_3",
  "9:16": "portrait_16_9",
};

// ---------- Video ----------

const videoInput = z.object({
  modelId: z.string().min(1),
  prompt,
  resolution: z.string().nullish(),
  ratio: z.string().nullish(),
  duration: z.number().int(),
  generateAudio: z.boolean().default(false),
  startAssetId: z.string().uuid().nullish(),
  /** Last frame (models with supportsEndImage); needs a start frame. */
  endAssetId: z.string().uuid().nullish(),
  characterId: z.string().uuid().nullish(),
  /** Animation: your own voice-over, one spoken line per line. */
  voiceScript: z.string().trim().max(3000, "Voice-over script is too long (3000 characters max)").nullish(),
  /** Animation: voice-over and background music switch on and off separately (both follow generateAudio when unset). */
  voiceOver: z.boolean().nullish(),
  music: z.boolean().nullish(),
  /** Animation: the voice to speak the lines (a text-to-speech model and one of its voices). */
  voiceModelId: z.string().min(1).nullish(),
  voice: z.string().min(1).max(200).nullish(),
  /** Animation: your own recorded voice-over, and your own music, instead of generated ones. */
  voiceAssetId: z.string().uuid().nullish(),
  musicAssetId: z.string().uuid().nullish(),
  /** Animation: who makes the background music: ElevenLabs through fal (default) or Suno through sunoapi.org. */
  musicEngine: z.enum(["elevenlabs", "suno"]).nullish(),
});

type AnimationSound = { voiceModelId?: string; voice?: string; voiceAssetId?: string; musicAssetId?: string };

/** Animation: checks the chosen voice and any uploaded voice-over or music, and returns what to store. */
async function animationSound(
  p: { voiceModelId?: string | null; voice?: string | null; voiceAssetId?: string | null; musicAssetId?: string | null },
  on: { voiceOver: boolean; music: boolean; duration: number },
): Promise<AnimationSound> {
  const out: AnimationSound = {};
  const audioAsset = async (id: string, what: string) => {
    const [a] = await db().select().from(assets).where(eq(assets.id, id));
    if (!a || a.type !== "audio") throw new InputError(`${what} not found`);
    return a;
  };
  if (p.voiceAssetId) {
    if (!on.voiceOver) throw new InputError("Turn the voice on to use your voice-over");
    const a = await audioAsset(p.voiceAssetId, "Voice-over track");
    if (a.durationS && a.durationS > on.duration) throw new InputError(`Your voice-over is ${a.durationS} s, longer than the ${on.duration} s video`);
    out.voiceAssetId = a.id;
  } else if (p.voiceModelId || p.voice) {
    if (!on.voiceOver) throw new InputError("Turn the voice on to pick a voice");
    if (!p.voiceModelId || !p.voice) throw new InputError("Pick a voice");
    const voiceModel = await loadModel(p.voiceModelId, "tts");
    const voices = voiceModel.capabilities.voices ?? [];
    if (voices.length && !voices.some((v) => v.id === p.voice)) throw new InputError("That voice isn't offered by this model");
    out.voiceModelId = voiceModel.id;
    out.voice = p.voice;
  }
  if (p.musicAssetId) {
    if (!on.music) throw new InputError("Turn music on to use your music");
    out.musicAssetId = (await audioAsset(p.musicAssetId, "Music track")).id;
  }
  return out;
}

export async function createVideoGeneration(
  user: User,
  raw: unknown,
  /**
   * startFrom: a job whose output becomes the first frame (canvas nodes, one-click apps).
   * waitFor: shorthand for startFrom with that job's first output.
   */
  opts: {
    parentId?: string;
    enqueue?: boolean;
    meta?: Meta;
    waitFor?: string;
    startFrom?: PendingOutput;
    endFrom?: PendingOutput;
    pendingPrompt?: PendingOutput[];
    /** Animation (canvas): a voice-over or music track another job is still making, used instead of a generated one. */
    voiceFrom?: PendingOutput;
    musicFrom?: PendingOutput;
  } = {},
) {
  const parsed = (opts.pendingPrompt?.length ? videoInput.extend({ prompt: openPrompt }) : videoInput).safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const { modelId, prompt, duration, startAssetId, characterId } = parsed.data;
  const voiceScript = parsed.data.voiceScript || null;
  const startFrom = opts.startFrom ?? (opts.waitFor ? { sourceGenerationId: opts.waitFor } : null);
  if (startFrom && (startAssetId || characterId)) throw new InputError("A chained video step can't also have a start frame");
  const textWaits = promptWaits(opts.pendingPrompt);
  const model = await loadModel(modelId, "video");
  const caps = model.capabilities;
  // Seedance refuses uploaded photos of real people, so a character video there sends the
  // character's authorized BytePlus asset ids as reference images instead of a keyframe.
  let seedanceAssets: string[] | null = null;
  if (characterId) {
    if (startAssetId) throw new InputError("Use either a character or a start frame, not both");
    if (caps.rejectsFaces) {
      const ch = await getCharacter(user, characterId);
      if (!ch) throw new InputError("Character not found");
      if (!ch.seedanceAssetIds.length) {
        throw new InputError(
          `${model.name} only accepts real people as authorized BytePlus assets. Add ${ch.name}'s asset ids on the character page, or pick Kling, Veo or Wan.`,
        );
      }
      seedanceAssets = ch.seedanceAssetIds;
    } else if (!caps.supportsStartImage) {
      throw new InputError(`${model.name} can't start from an image, so it can't use a character`);
    }
  }
  // A character video (or a chained app step) starts from an image, so it follows the start-image rules.
  const fromImage = Boolean(startAssetId || (characterId && !seedanceAssets) || startFrom);
  if (startFrom && !caps.supportsStartImage) throw new InputError(`${model.name} can't start from an image`);
  if (opts.endFrom && !startFrom && !startAssetId) throw new InputError("An end frame needs a start frame too");
  if (opts.endFrom && !caps.supportsEndImage) throw new InputError(`${model.name} can't end on a given frame`);

  const resolution = caps.resolutions ? parsed.data.resolution : null;
  if (caps.resolutions && (!resolution || !caps.resolutions.includes(resolution))) {
    throw new InputError("That resolution isn't supported by this model");
  }

  if (startAssetId) {
    if (!caps.supportsStartImage) throw new InputError("This model can't start from an image");
    const [asset] = await db().select().from(assets).where(eq(assets.id, startAssetId));
    if (!asset || asset.type !== "image") throw new InputError("Start image not found");
    if (!START_IMAGE_TYPES.includes(asset.contentType)) throw new InputError("Start images must be PNG, JPEG or WebP");
  }
  const endAssetId = parsed.data.endAssetId ?? null;
  if (endAssetId) {
    if (!startAssetId && !startFrom) throw new InputError("An end frame needs a start frame too");
    if (!caps.supportsEndImage) throw new InputError(`${model.name} can't end on a given frame`);
    const [asset] = await db().select().from(assets).where(eq(assets.id, endAssetId));
    if (!asset || asset.type !== "image") throw new InputError("End image not found");
    if (!START_IMAGE_TYPES.includes(asset.contentType)) throw new InputError("End images must be PNG, JPEG or WebP");
  }
  // With a start image, some models take the image's aspect ratio instead of a chosen one.
  // For a character video the chosen ratio still sets the keyframe's shape.
  const chosenRatio = parsed.data.ratio ?? null;
  const ratioIgnored = fromImage && caps.startImageForcesRatio;
  if ((characterId || !ratioIgnored) && (chosenRatio === null || !(caps.ratios ?? []).includes(chosenRatio))) {
    throw new InputError("Pick an aspect ratio this model supports");
  }
  const ratio = ratioIgnored ? null : chosenRatio;

  if (caps.durations) {
    if (!caps.durations.includes(duration)) throw new InputError(`Duration must be one of ${caps.durations.join(", ")} seconds`);
  } else if (duration < (caps.minDuration ?? 1) || duration > (caps.maxDuration ?? 10)) {
    throw new InputError(`Duration must be ${caps.minDuration}–${caps.maxDuration} seconds`);
  }
  // Animation splits sound into a voice-over and background music.
  const split = Boolean(caps.supportsVoiceScript);
  const voiceOver = split ? (parsed.data.voiceOver ?? parsed.data.generateAudio) : false;
  const music = split ? (parsed.data.music ?? parsed.data.generateAudio) : false;
  const generateAudio = split ? voiceOver || music : caps.alwaysAudio || parsed.data.generateAudio;
  if (generateAudio && !caps.supportsAudio && !caps.alwaysAudio) throw new InputError("This model can't generate audio");
  if (voiceScript && !caps.supportsVoiceScript) throw new InputError(`${model.name} doesn't take a voice-over script`);
  if (voiceScript && !voiceOver) throw new InputError("Turn the voice on to use a voice-over script");
  const sound = split ? await animationSound(parsed.data, { voiceOver, music, duration }) : {};
  if ((opts.voiceFrom || opts.musicFrom) && !split) throw new InputError(`${model.name} doesn't take a voice or music track`);
  if (opts.voiceFrom && !voiceOver) throw new InputError("Turn the voice on to use the connected voice track");
  if (opts.musicFrom && !music) throw new InputError("Turn music on to use the connected music track");
  if ((opts.voiceFrom && sound.voiceAssetId) || (opts.musicFrom && sound.musicAssetId)) throw new InputError("Use either a library track or a connected one, not both");
  // A track still being made counts as your own: it isn't generated (or charged) again here.
  const ownVoice = Boolean(sound.voiceAssetId || opts.voiceFrom);
  const ownMusic = Boolean(sound.musicAssetId || opts.musicFrom);
  const sunoMusic = music && !ownMusic && parsed.data.musicEngine === "suno";
  if (sunoMusic && !secret("SUNO_API_KEY")) throw new InputError("Suno music needs a sunoapi.org key (Settings)");

  const estCostMicros = estimateVideoMicros(model.pricing, caps, {
    resolution,
    ratio,
    duration,
    // Your own recordings cost nothing to make.
    audio: split ? voiceOver && !ownVoice : generateAudio,
    music: music && !ownMusic && !sunoMusic,
  }) + (sunoMusic ? SUNO_EST_MICROS : 0);

  if (seedanceAssets) {
    const gen = await reserveAndCreateGeneration({
      userId: user.id,
      model,
      kind: "video",
      inputs: {
        prompt,
        resolution,
        ratio,
        duration,
        generateAudio,
        startAssetId: null,
        referenceAssetIds: seedanceAssets,
        ...(await characterSnapshot(user, characterId!)),
        ...opts.meta,
      },
      estCostMicros,
      parentId: opts.parentId,
    });
    await addWaits(gen.id, textWaits);
    if (opts.enqueue !== false && !textWaits.length) await enqueueOrRelease(gen);
    return gen;
  }

  if (!characterId) {
    const inputs = {
      prompt,
      resolution,
      ratio,
      duration,
      generateAudio,
      startAssetId: startAssetId ?? null,
      ...(endAssetId ? { endAssetId } : {}),
      ...(voiceScript ? { voiceScript } : {}),
      ...(split ? { voiceOver, music, ...sound, ...(sunoMusic ? { musicEngine: "suno" } : {}) } : {}),
      // Shown on the library page as "first frame from"; the wait itself is a generation_waits row.
      ...(startFrom ? { keyframeGenerationId: startFrom.sourceGenerationId } : {}),
      ...opts.meta,
    };
    const gen = await reserveAndCreateGeneration({ userId: user.id, model, kind: "video", inputs, estCostMicros, parentId: opts.parentId });
    // A chained step is started by the worker once the images and tracks it needs exist.
    const pending = (slot: string, from: PendingOutput | null | undefined, fail: string): Wait[] =>
      from ? [{ slot, sourceGenerationId: from.sourceGenerationId, outputIndex: from.outputIndex, failMessage: from.failMessage ?? fail }] : [];
    const waits: Wait[] = [
      ...textWaits,
      ...pending("startAssetId", startFrom, "The image this video starts from failed, so the video wasn't made"),
      ...pending("endAssetId", opts.endFrom, "The image this video ends on failed, so the video wasn't made"),
      ...pending("voiceAssetId", opts.voiceFrom, "The voice track failed, so the animation wasn't made"),
      ...pending("musicAssetId", opts.musicFrom, "The music track failed, so the animation wasn't made"),
    ];
    await addWaits(gen.id, waits);
    if (opts.enqueue !== false && !waits.length) await enqueueOrRelease(gen);
    return gen;
  }

  // The keyframe below is drawn from the prompt right away, so it can't wait for text.
  if (textWaits.length) throw new InputError("A character video's prompt can't come from a Read image node that hasn't run yet. Run that node first.");

  // Character video: first a keyframe image of the character, then image-to-video from it.
  // Both are reserved against the caps now; the video waits (queued) until the keyframe is done.
  const ch = await getCharacter(user, characterId);
  const kfModel = await keyframeModel({ hasLora: Boolean(ch?.loraUrl) });
  if (!kfModel) throw new InputError("No image model that takes reference photos is set up, so character videos aren't available");
  const shape = kfModel.capabilities.aspectRatios
    ? { aspectRatio: chosenRatio }
    : { imageSize: RATIO_TO_IMAGE_SIZE[chosenRatio!] ?? "landscape_16_9" };
  const keyframe = await createImageGeneration(
    user,
    { modelId: kfModel.id, prompt: `Opening frame of a video: ${prompt}`, numImages: 1, characterId, ...shape },
    { enqueue: false, meta: opts.meta },
  );
  let gen: Generation;
  try {
    gen = await reserveAndCreateGeneration({
      userId: user.id,
      model,
      kind: "video",
      inputs: {
        prompt,
        resolution,
        ratio,
        duration,
        generateAudio,
        startAssetId: null,
        keyframeGenerationId: keyframe.id,
        ...(await characterSnapshot(user, characterId)),
        ...opts.meta,
      },
      estCostMicros,
      parentId: opts.parentId,
    });
    await addWaits(gen.id, [
      { slot: "startAssetId", sourceGenerationId: keyframe.id, failMessage: "The keyframe image failed, so the video wasn't made" },
    ]);
  } catch (e) {
    await db()
      .update(generations)
      .set({ status: "failed", error: "Cancelled: the video part couldn't be started", completedAt: new Date() })
      .where(eq(generations.id, keyframe.id));
    throw e;
  }
  if (opts.enqueue !== false) await enqueueOrRelease(keyframe);
  return gen;
}

// ---------- Read image (canvas) ----------

const readInput = z.object({ prompt: z.string().trim().max(2000, "Prompt is too long (2000 characters max)"), imageAssetId: z.string().uuid().nullish() });

/**
 * Claude reads an image and writes text (a description, a prompt, the text in it), which the
 * canvas passes on to other nodes. Runs on your Claude plan, so it costs nothing here.
 * imageFrom: the image is another job's output, not made yet. pendingPrompt: text still being written.
 */
export async function createReadGeneration(
  user: User,
  raw: unknown,
  opts: { enqueue?: boolean; meta?: Meta; imageFrom?: PendingOutput; pendingPrompt?: PendingOutput[] } = {},
) {
  const parsed = readInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const { prompt, imageAssetId } = parsed.data;
  if (!prompt && !opts.pendingPrompt?.length) throw new InputError("Write what Claude should write about the image");
  if (Boolean(imageAssetId) === Boolean(opts.imageFrom)) throw new InputError("Connect one image to read");
  const [model] = await listModels("llm");
  if (!model) throw new InputError("Reading images isn't set up on this server");
  if (imageAssetId) {
    const [a] = await db().select().from(assets).where(eq(assets.id, imageAssetId));
    if (!a || a.type !== "image") throw new InputError("Image not found");
    if (!START_IMAGE_TYPES.includes(a.contentType)) throw new InputError("Claude can read PNG, JPEG or WebP images");
  }
  const gen = await reserveAndCreateGeneration({
    userId: user.id,
    model,
    kind: "llm",
    inputs: { prompt, imageAssetId: imageAssetId ?? null, ...opts.meta },
    estCostMicros: 0,
  });
  const waits = promptWaits(opts.pendingPrompt);
  if (opts.imageFrom) {
    waits.push({
      slot: "imageAssetId",
      sourceGenerationId: opts.imageFrom.sourceGenerationId,
      outputIndex: opts.imageFrom.outputIndex,
      failMessage: opts.imageFrom.failMessage ?? "The image to read failed, so it wasn't read",
    });
  }
  await addWaits(gen.id, waits);
  if (opts.enqueue !== false && !waits.length) await enqueueOrRelease(gen);
  return gen;
}

// ---------- Talking clips (Phase 3) ----------

/** Our own ceiling on clip length; the talking-video models don't state one. */
export const MAX_TALK_SECONDS = 60;
/** Generated speech can run a little longer than the estimate, so the reservation has headroom. */
const TALK_ESTIMATE_MARGIN = 1.15;

const talkInput = z.object({
  talkModelId: z.string().min(1),
  imageAssetId: z.string().uuid({ message: "Pick a face image" }).nullish(),
  script: z.string().trim().max(5000, "The script is too long").nullish(),
  voiceModelId: z.string().nullish(),
  voice: z.string().nullish(),
  speed: z.number().min(0.7).max(1.2).nullish(),
  audioAssetId: z.string().uuid().nullish(),
  avatarId: z.string().uuid().nullish(),
});

/** Estimated cost of a talking clip made from a script: the voice track plus the lipsync. */
export function estimateTalkMicros(talkModel: Model, voiceModel: Model, script: string, speed = 1) {
  return ttsCostMicros(voiceModel, script) + talkCostMicros(talkModel, estimateSpeechSeconds(script, speed) * TALK_ESTIMATE_MARGIN);
}

function ttsCostMicros(model: Model, text: string) {
  return Math.round((text.length / 1000) * model.pricing.usd * MICROS);
}
function talkCostMicros(model: Model, seconds: number) {
  return Math.round(Math.ceil(seconds) * model.pricing.usd * MICROS);
}

/**
 * A talking clip: a face image + a voice track → lip-synced video. The voice is either an
 * uploaded track, or generated from a script (a speech job the clip then waits for).
 */
export async function createTalkGeneration(
  user: User,
  raw: unknown,
  /**
   * faceFrom: a job whose output becomes the face (canvas nodes); then imageAssetId is left out.
   * audioFrom: a job whose output is the voice track (a canvas Voice or Music node), with how long it's
   * expected to run, for the price; the clip speaks that track instead of a script.
   */
  opts: { parentId?: string; enqueue?: boolean; meta?: Meta; faceFrom?: PendingOutput; audioFrom?: PendingOutput & { seconds: number } } = {},
) {
  const parsed = talkInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const p = parsed.data;
  const talkModel = await loadModel(p.talkModelId, "lipsync");
  const maxSeconds = Math.min(talkModel.capabilities.maxSeconds ?? MAX_TALK_SECONDS, MAX_TALK_SECONDS);

  let faceId: string | null = null;
  const faceWait: Wait[] = [];
  if (opts.faceFrom) {
    if (p.imageAssetId) throw new InputError("Use either a face image or a connected image, not both");
    faceWait.push({
      slot: "imageAssetId",
      sourceGenerationId: opts.faceFrom.sourceGenerationId,
      outputIndex: opts.faceFrom.outputIndex,
      failMessage: opts.faceFrom.failMessage ?? "The face image failed, so the clip wasn't made",
    });
  } else {
    if (!p.imageAssetId) throw new InputError("Pick a face image");
    const [face] = await db().select().from(assets).where(eq(assets.id, p.imageAssetId));
    if (!face || face.type !== "image") throw new InputError("Face image not found");
    if (!START_IMAGE_TYPES.includes(face.contentType)) throw new InputError("The face image must be PNG, JPEG or WebP");
    faceId = face.id;
  }

  let avatar: { avatarId: string; avatarName: string } | Record<string, never> = {};
  if (p.avatarId) {
    const [a] = await db().select().from(schema.avatars).where(and(eq(schema.avatars.id, p.avatarId), seenBy(schema.avatars.privateTo, user)));
    if (!a) throw new InputError("Avatar not found");
    avatar = { avatarId: a.id, avatarName: a.name };
  }

  // Voice from a track another job is making (canvas).
  if (opts.audioFrom) {
    if (p.audioAssetId) throw new InputError("Use either a voice track or a connected one, not both");
    const seconds = Math.ceil(opts.audioFrom.seconds);
    if (seconds > maxSeconds) throw new InputError(`Clips can be at most ${maxSeconds} seconds; the connected track runs about ${seconds}`);
    const gen = await reserveAndCreateGeneration({
      userId: user.id,
      model: talkModel,
      kind: "lipsync",
      inputs: { imageAssetId: faceId, audioAssetId: null, audioGenerationId: opts.audioFrom.sourceGenerationId, script: p.script ?? null, ...avatar, ...opts.meta },
      estCostMicros: talkCostMicros(talkModel, seconds * TALK_ESTIMATE_MARGIN),
      parentId: opts.parentId,
    });
    await addWaits(gen.id, [
      ...faceWait,
      {
        slot: "audioAssetId",
        sourceGenerationId: opts.audioFrom.sourceGenerationId,
        outputIndex: opts.audioFrom.outputIndex,
        failMessage: opts.audioFrom.failMessage ?? "The voice track failed, so the clip wasn't made",
      },
    ]);
    return gen;
  }

  // Voice from an uploaded track.
  if (p.audioAssetId) {
    const [track] = await db().select().from(assets).where(eq(assets.id, p.audioAssetId));
    if (!track || track.type !== "audio" || !track.durationS) throw new InputError("Voice track not found");
    if (track.durationS > maxSeconds) throw new InputError(`Clips can be at most ${maxSeconds} seconds; this track is ${track.durationS}`);
    const gen = await reserveAndCreateGeneration({
      userId: user.id,
      model: talkModel,
      kind: "lipsync",
      inputs: { imageAssetId: faceId, audioAssetId: track.id, script: p.script ?? null, ...avatar, ...opts.meta },
      estCostMicros: talkCostMicros(talkModel, track.durationS),
      parentId: opts.parentId,
    });
    await addWaits(gen.id, faceWait);
    if (opts.enqueue !== false && !faceWait.length) await enqueueOrRelease(gen);
    return gen;
  }

  // Voice generated from a script.
  const script = p.script?.trim();
  if (!script) throw new InputError("Write a script, or upload a voice track");
  if (!p.voiceModelId || !p.voice) throw new InputError("Pick a voice");
  const voiceModel = await loadModel(p.voiceModelId, "tts");
  const voices = voiceModel.capabilities.voices ?? [];
  if (voices.length && !voices.some((v) => v.id === p.voice)) throw new InputError("That voice isn't offered by this model");
  if (script.length > (voiceModel.capabilities.maxChars ?? 3000)) {
    throw new InputError(`That script is too long for ${voiceModel.name} (${voiceModel.capabilities.maxChars} characters max)`);
  }
  const seconds = estimateSpeechSeconds(script, p.speed ?? 1);
  if (seconds > maxSeconds) throw new InputError(`That script runs about ${seconds} s; clips can be at most ${maxSeconds} s`);

  const speech = await reserveAndCreateGeneration({
    userId: user.id,
    model: voiceModel,
    kind: "tts",
    inputs: { text: script, voice: p.voice, speed: p.speed ?? 1, ...opts.meta },
    estCostMicros: ttsCostMicros(voiceModel, script),
  });
  let gen: Generation;
  try {
    gen = await reserveAndCreateGeneration({
      userId: user.id,
      model: talkModel,
      kind: "lipsync",
      inputs: { imageAssetId: faceId, audioAssetId: null, audioGenerationId: speech.id, script, ...avatar, ...opts.meta },
      estCostMicros: talkCostMicros(talkModel, seconds * TALK_ESTIMATE_MARGIN),
      parentId: opts.parentId,
    });
    await addWaits(gen.id, [
      ...faceWait,
      { slot: "audioAssetId", sourceGenerationId: speech.id, failMessage: "The voice track failed, so the clip wasn't made" },
    ]);
  } catch (e) {
    await db()
      .update(generations)
      .set({ status: "failed", error: "Cancelled: the clip couldn't be started", completedAt: new Date() })
      .where(eq(generations.id, speech.id));
    throw e;
  }
  if (opts.enqueue !== false) await enqueueOrRelease(speech);
  return gen;
}

const speechInput = z.object({
  text: z.string().trim().min(1, "Write what the voice should say"),
  voiceModelId: z.string().min(1, "Pick a voice"),
  voice: z.string().min(1, "Pick a voice").max(200),
  speed: z.number().min(0.5).max(2).default(1),
  // Voice page: ElevenLabs voice_settings (ignored for other models).
  stability: z.number().min(0).max(1).nullish(),
  similarity: z.number().min(0).max(1).nullish(),
  style: z.number().min(0).max(1).nullish(),
});

/** Speech from a script, saved to the library as an audio track (Studio's voice-overs, the Voice page). */
export async function createSpeechGeneration(user: User, raw: unknown, opts: { enqueue?: boolean; meta?: Record<string, unknown> } = {}): Promise<Generation> {
  const p = speechInput.safeParse(raw);
  if (!p.success) throw new InputError(p.error.issues[0]?.message ?? "Invalid input");
  const { text, voiceModelId, voice, speed } = p.data;
  const model = await loadModel(voiceModelId, "tts");
  // Only ElevenLabs called directly sends voice_settings, so only its jobs record them.
  const settings: Record<string, number> = {};
  if (model.provider === "elevenlabs") {
    for (const k of ["stability", "similarity", "style"] as const) {
      const v = p.data[k];
      if (typeof v === "number") settings[k] = v;
    }
  }
  const voices = model.capabilities.voices ?? [];
  if (voices.length && !voices.some((v) => v.id === voice)) throw new InputError("That voice isn't offered by this model");
  const max = model.capabilities.maxChars ?? 3000;
  if (text.length > max) throw new InputError(`That script is too long for ${model.name} (${max} characters max)`);
  const gen = await reserveAndCreateGeneration({
    userId: user.id,
    model,
    kind: "tts",
    inputs: { text, voice, speed, ...settings, ...opts.meta },
    estCostMicros: ttsCostMicros(model, text),
  });
  if (opts.enqueue !== false) await enqueueOrRelease(gen);
  return gen;
}

const PREVIEW_TEXT = "Hi! This is how I sound. I can read any script you write for me.";

/** A short sample of a voice, made once and then reused by the whole team. */
export async function voicePreview(user: User, voiceModelId: string, voice: string) {
  const model = await loadModel(voiceModelId, "tts");
  const voices = model.capabilities.voices ?? [];
  if (voices.length && !voices.some((v) => v.id === voice)) throw new InputError("That voice isn't offered by this model");
  const [existing] = await db()
    .select()
    .from(generations)
    .where(
      and(
        eq(generations.modelId, model.id),
        inArray(generations.status, ["queued", "running", "finalizing", "succeeded"]),
        sql`${generations.inputs}->>'preview' = 'true'`,
        sql`${generations.inputs}->>'voice' = ${voice}`,
      ),
    )
    .orderBy(desc(generations.createdAt))
    .limit(1);
  if (existing) return existing;
  const gen = await reserveAndCreateGeneration({
    userId: user.id,
    model,
    kind: "tts",
    inputs: { text: PREVIEW_TEXT, voice, speed: 1, preview: true },
    estCostMicros: ttsCostMicros(model, PREVIEW_TEXT),
  });
  await enqueueOrRelease(gen);
  return gen;
}

/** Runs a generation again with the same model and settings (goes through the budget guard again). */
// ---------- Animation edits ----------

type EditScene = { title: string; start: number; end: number };

const animationEditInput = z.object({
  /** Index into the video's scenes; null or missing = the whole video. */
  scene: z.number().int().min(0).nullish(),
  instruction: z.string().trim().min(1, "Describe the change").max(2000, "That's too long (2000 characters max)"),
});

/** An animation whose page was kept, so it can be edited. */
export function isEditableAnimation(g: { modelId: string; status: string; inputs: Record<string, unknown> }): boolean {
  return (
    EDITABLE_ANIMATION_MODELS.includes(g.modelId) &&
    g.status === "succeeded" &&
    Array.isArray(g.inputs.sourceFiles) &&
    (g.inputs.sourceFiles as string[]).some((k) => k.endsWith("/index.html"))
  );
}

/**
 * A new version of an animation: Claude changes its page (one scene, or the whole video) as asked
 * and it's recorded again with the same voice and music. Free: nothing is spoken or composed again.
 */
export async function createAnimationEdit(user: User, sourceId: string, raw: unknown) {
  const parsed = animationEditInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  if (!z.string().uuid().safeParse(sourceId).success) throw new InputError("Video not found");
  const [src] = await db().select().from(generations).where(eq(generations.id, sourceId));
  if (!src) throw new InputError("Video not found");
  const scenes = (src.inputs.scenes as EditScene[] | undefined) ?? [];
  const i = parsed.data.scene;
  if (i != null && !scenes[i]) throw new InputError("That scene doesn't exist");
  return editAnimation(user, src, i != null ? scenes[i] : null, parsed.data.instruction);
}

async function editAnimation(user: User, src: Generation, scene: EditScene | null, instruction: string) {
  if (!isEditableAnimation(src)) {
    throw new InputError(
      src.status !== "succeeded" ? "Wait until the video has finished before editing it." : "This video can't be edited: it was made before editing existed.",
    );
  }
  const model = await loadModel(src.modelId, "video");
  const s = src.inputs;
  const gen = await reserveAndCreateGeneration({
    userId: user.id,
    model,
    kind: "video",
    inputs: {
      prompt: instruction,
      editOf: src.id,
      editScene: scene,
      resolution: s.resolution ?? null,
      ratio: s.ratio ?? null,
      duration: s.duration,
      generateAudio: Boolean(s.generateAudio),
    },
    estCostMicros: 0,
    parentId: src.id,
  });
  await enqueueOrRelease(gen);
  return gen;
}

export async function rerunGeneration(user: User, id: string) {
  const [gen] = await db().select().from(generations).where(eq(generations.id, id));
  if (!gen) throw new InputError("Generation not found");
  if (gen.kind === "video" && typeof gen.inputs.editOf === "string") {
    // An edit runs again as the same change to the same video.
    const [src] = await db().select().from(generations).where(eq(generations.id, gen.inputs.editOf));
    if (!src) throw new InputError("The video this edit changed has been deleted");
    return editAnimation(user, src, (gen.inputs.editScene as EditScene | null) ?? null, String(gen.inputs.prompt));
  }
  if (gen.modelId === "studio-render") {
    // The same timeline as rendered then, not the project as it is now.
    const { rerenderStudio } = await import("@/lib/studio");
    return rerenderStudio(user, gen);
  }
  if (gen.modelId === "design-render") {
    // The same layers as exported then, not the design as it is now.
    const { reexportDesign } = await import("@/lib/design");
    return reexportDesign(user, gen);
  }
  const raw = { ...gen.inputs, modelId: gen.modelId };
  if (gen.kind === "image") return createImageGeneration(user, raw, { parentId: gen.id });
  if (gen.kind === "video") return createVideoGeneration(user, raw, { parentId: gen.id });
  if (gen.kind === "lipsync") {
    // Re-uses the same voice track; no new speech is generated.
    const t = gen.inputs as { imageAssetId: string; audioAssetId: string | null; script?: string; avatarId?: string };
    if (!t.audioAssetId) throw new InputError("This clip never got its voice track, so it can't be re-run");
    return createTalkGeneration(
      user,
      { talkModelId: gen.modelId, imageAssetId: t.imageAssetId, audioAssetId: t.audioAssetId, script: t.script, avatarId: t.avatarId },
      { parentId: gen.id },
    );
  }
  if (gen.kind === "llm") {
    // Read the same image again with the same prompt (Claude may word it differently).
    const r = gen.inputs as { prompt?: string; imageAssetId?: string | null };
    return createReadGeneration(user, { prompt: r.prompt ?? "", imageAssetId: r.imageAssetId ?? null });
  }
  throw new InputError("This kind of generation can't be re-run yet");
}

// ---------- Views ----------

export type AssetView = {
  id: string;
  url: string;
  type: string;
  contentType: string;
  width: number | null;
  height: number | null;
  durationS: number | null;
};

export type GenerationView = {
  id: string;
  kind: Generation["kind"];
  status: Generation["status"];
  modelId: string;
  modelName: string;
  prompt: string;
  inputs: Record<string, unknown>;
  estCostMicros: number;
  costMicros: number | null;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
  /** While it's being made: how long this model usually takes, start to finish (seconds); null if unknown. */
  typicalS: number | null;
  parentId: string | null;
  userEmail: string;
  /** The person whose private library holds it; null when it's in the shared Library. */
  privateTo: string | null;
  assets: AssetView[];
};

export function assetView(a: typeof assets.$inferSelect): AssetView {
  return {
    id: a.id,
    url: publicUrl(a.storageKey),
    type: a.type,
    contentType: a.contentType,
    width: a.width,
    height: a.height,
    durationS: a.durationS,
  };
}

export type LibraryFilters = {
  kind?: "image" | "video" | "lipsync" | "tts";
  avatarId?: string;
  appSlug?: string;
  modelId?: string;
  userId?: string;
  status?: Generation["status"];
  folderId?: string;
  from?: Date;
  to?: Date; // exclusive
  ids?: string[];
  /** Versions made by editing this animation. */
  editOf?: string;
  /** Versions made by editing this image (Edit image page). */
  revisionOf?: string;
  /** Renders of this Studio project. */
  studioProjectId?: string;
  /** Renders of any Studio project (the gallery's "Rendered videos"). */
  studioRenders?: boolean;
  /** This person's private library. Without it, private items are left out (unless asked for by id). */
  privateTo?: string;
  /** Shared items plus this person's own private ones (an avatar's own page). */
  visibleTo?: string;
  /** Voice page: speech only, without the voice pickers' samples or music made by hidden models (Studio's music lane). */
  speechOnly?: boolean;
  /** Words in the prompt or the model's name (Library search). */
  q?: string;
  /** Skip this many of the newest matches (Library "Load more"). */
  offset?: number;
  limit?: number;
};

/**
 * A Postgres regex matching a search word at the start of a word, taken literally: "cat" finds
 * "cat" and "cats" but not "location".
 */
export function wordStartPattern(text: string): string {
  return `\\m${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`;
}

/**
 * The team library is shared: any signed-in member can see every generation, except the ones
 * someone moved to their private library. Those show only with `privateTo` (their owner's view);
 * looking items up by id still finds them, so a board or app keeps its own results.
 */
export async function listGenerations(f: LibraryFilters = {}): Promise<GenerationView[]> {
  const where: SQL[] = [];
  if (f.kind) where.push(eq(generations.kind, f.kind));
  // Training runs and bare speech tracks aren't library items; they're shown where they're used.
  else if (!f.ids) where.push(inArray(generations.kind, ["image", "video", "lipsync"]));
  if (f.modelId) where.push(eq(generations.modelId, f.modelId));
  if (f.avatarId) where.push(sql`${generations.inputs}->>'avatarId' = ${f.avatarId}`);
  if (f.appSlug) where.push(sql`${generations.inputs}->>'appSlug' = ${f.appSlug}`);
  if (f.userId) where.push(eq(generations.userId, f.userId));
  if (f.status) where.push(eq(generations.status, f.status));
  if (f.from) where.push(gte(generations.createdAt, f.from));
  if (f.to) where.push(lt(generations.createdAt, f.to));
  const q = f.q?.trim();
  if (q) {
    // Every word must start a word in the prompt or the model's name, in any order.
    for (const word of q.split(/\s+/).slice(0, 8)) {
      const p = wordStartPattern(word);
      where.push(sql`(${generations.inputs}->>'prompt' ~* ${p} or ${models.name} ~* ${p})`);
    }
  }
  if (f.ids) where.push(inArray(generations.id, f.ids));
  if (f.editOf) where.push(sql`${generations.inputs}->>'editOf' = ${f.editOf}`);
  if (f.revisionOf) where.push(sql`${generations.inputs}->>'revisionOf' = ${f.revisionOf}`);
  if (f.studioProjectId) where.push(sql`${generations.inputs}->>'studioProjectId' = ${f.studioProjectId}`);
  if (f.studioRenders) where.push(sql`${generations.inputs}->>'studioProjectId' is not null`);
  if (f.speechOnly) {
    where.push(sql`coalesce(${generations.inputs}->>'preview', 'false') <> 'true'`);
    where.push(sql`coalesce(${models.capabilities}->>'hidden', 'false') <> 'true'`);
  }
  if (f.privateTo) where.push(eq(generations.privateTo, f.privateTo));
  else if (f.visibleTo) where.push(seenBy(generations.privateTo, { id: f.visibleTo })!);
  else if (!f.ids) where.push(isNull(generations.privateTo));
  if (f.folderId) {
    const inFolder = db()
      .select({ id: folderGenerations.generationId })
      .from(folderGenerations)
      // A project's view also shows what is in its folders.
      .where(
        inArray(
          folderGenerations.folderId,
          db()
            .select({ id: schema.folders.id })
            .from(schema.folders)
            .where(or(eq(schema.folders.id, f.folderId), eq(schema.folders.parentId, f.folderId))),
        ),
      );
    where.push(inArray(generations.id, inFolder));
  }

  const rows = await db()
    .select({ gen: generations, modelName: models.name, userEmail: users.email })
    .from(generations)
    .innerJoin(models, eq(models.id, generations.modelId))
    .innerJoin(users, eq(users.id, generations.userId))
    .where(where.length ? and(...where) : undefined)
    // id as a tie-break, so pages (offset) never repeat or skip items made at the same moment.
    .orderBy(desc(generations.createdAt), desc(generations.id))
    .limit(Math.min(f.limit ?? 60, 200))
    .offset(Math.max(0, f.offset ?? 0));
  if (rows.length === 0) return [];

  const assetRows = await db()
    .select()
    .from(assets)
    .where(inArray(assets.generationId, rows.map((r) => r.gen.id)))
    .orderBy(assets.storageKey);

  const pendingModels = [...new Set(rows.filter((r) => !(TERMINAL_STATUSES as readonly string[]).includes(r.gen.status)).map((r) => r.gen.modelId))];
  const typical = pendingModels.length ? await typicalSeconds(pendingModels) : new Map<string, number | null>();

  return rows.map(({ gen, modelName, userEmail }) => ({
    id: gen.id,
    kind: gen.kind,
    status: gen.status,
    modelId: gen.modelId,
    modelName,
    prompt: String(gen.inputs.prompt ?? ""),
    inputs: gen.inputs,
    estCostMicros: gen.estCostMicros,
    costMicros: gen.costMicros,
    error: gen.error,
    createdAt: gen.createdAt.toISOString(),
    completedAt: gen.completedAt?.toISOString() ?? null,
    typicalS: typical.get(gen.modelId) ?? null,
    parentId: gen.parentId,
    userEmail,
    privateTo: gen.privateTo,
    assets: assetRows.filter((a) => a.generationId === gen.id).map(assetView),
  }));
}

// How long each model usually takes (median of its last 20 finished jobs), kept for 5 minutes:
// a job's live view is re-read every second while it runs.
const TYPICAL_TTL_MS = 5 * 60_000;
const typicalCache = new Map<string, { s: number | null; at: number }>();

async function typicalSeconds(modelIds: string[]): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>();
  for (const id of modelIds) {
    const hit = typicalCache.get(id);
    if (hit && Date.now() - hit.at < TYPICAL_TTL_MS) {
      out.set(id, hit.s);
      continue;
    }
    const [row] = await db().execute<{ s: number | null }>(sql`
      select percentile_cont(0.5) within group (order by d) as s from (
        select extract(epoch from (${generations.completedAt} - ${generations.createdAt})) as d
        from ${generations}
        where ${generations.modelId} = ${id} and ${generations.status} = 'succeeded' and ${generations.completedAt} is not null
        order by ${generations.createdAt} desc limit 20
      ) recent`);
    const s = row?.s == null ? null : Math.round(Number(row.s));
    typicalCache.set(id, { s, at: Date.now() });
    out.set(id, s);
  }
  return out;
}

export type JobActivity = { id: string; kind: Generation["kind"]; status: Generation["status"]; prompt: string; modelName: string; completedAt: string | null };

/**
 * For the "job finished" alerts: this person's jobs that are still going, and the ones that finished
 * in the last 10 minutes. Voice-picker samples are left out.
 */
export async function jobActivity(userId: string): Promise<JobActivity[]> {
  const since = new Date(Date.now() - 10 * 60 * 1000);
  const rows = await db()
    .select({ gen: generations, modelName: models.name })
    .from(generations)
    .innerJoin(models, eq(models.id, generations.modelId))
    .where(
      and(
        eq(generations.userId, userId),
        or(inArray(generations.status, ["queued", "running", "finalizing"]), gte(generations.completedAt, since)),
        sql`coalesce(${generations.inputs}->>'preview', 'false') <> 'true'`,
      ),
    )
    .orderBy(desc(generations.createdAt))
    .limit(50);
  return rows.map(({ gen, modelName }) => ({
    id: gen.id,
    kind: gen.kind,
    status: gen.status,
    prompt: String(gen.inputs.prompt ?? gen.inputs.text ?? "").slice(0, 140),
    modelName,
    completedAt: gen.completedAt?.toISOString() ?? null,
  }));
}

export async function recentGenerations(limit = 24, kind?: "image" | "video") {
  return listGenerations({ limit, kind });
}

export async function getGenerationView(id: string): Promise<GenerationView | null> {
  if (!z.string().uuid().safeParse(id).success) return null;
  const [view] = await listGenerations({ ids: [id], limit: 1 });
  return view ?? null;
}

/** An image the user can pick as a start frame: any generated or uploaded image, but not someone else's private upload. */
export async function getImageAsset(viewer: Viewer, id: string): Promise<AssetView | null> {
  if (!z.string().uuid().safeParse(id).success) return null;
  const [a] = await db().select().from(assets).where(and(eq(assets.id, id), eq(assets.type, "image"), seenBy(assets.privateTo, viewer)));
  return a ? assetView(a) : null;
}

/**
 * Deletes a Library item and its files for good. Refused while it's still being made, while another job
 * waits on it, or while one of its files is an avatar's portrait or a character's reference photo.
 * Spend records stay (unlinked); folder links and its files' records go with it.
 */
/**
 * Stops a job that is queued or still being made: it is marked failed ("Cancelled"), the worker
 * stops checking on it, and its estimated cost no longer counts against the budget. Jobs waiting on
 * its output are cancelled too. Work a provider has already started may still be billed by them.
 */
export async function cancelGeneration(id: string): Promise<void> {
  if (!z.string().uuid().safeParse(id).success) throw new InputError("Generation not found");
  const stop = async (genId: string, error: string): Promise<boolean> => {
    const changed = await db()
      .update(generations)
      .set({ status: "failed", error, completedAt: new Date() })
      .where(and(eq(generations.id, genId), inArray(generations.status, ["queued", "running"])))
      .returning({ id: generations.id });
    if (!changed.length) return false;
    for (const w of await waitersOf(genId)) await stop(w.generationId, w.failMessage);
    return true;
  };
  if (await stop(id, "Cancelled")) return;
  const [gen] = await db().select({ status: generations.status }).from(generations).where(eq(generations.id, id));
  if (!gen) throw new InputError("Generation not found");
  throw new InputError(gen.status === "finalizing" ? "It's being saved, so it can't be cancelled now." : "It has already finished.");
}

export async function deleteGeneration(id: string): Promise<void> {
  if (!z.string().uuid().safeParse(id).success) throw new InputError("Generation not found");
  const [gen] = await db().select({ status: generations.status }).from(generations).where(eq(generations.id, id));
  if (!gen) throw new InputError("Generation not found");
  if (gen.status !== "succeeded" && gen.status !== "failed") throw new InputError("It's still being made. Delete it once it has finished.");

  const waiting = await db()
    .select({ id: generations.id })
    .from(schema.generationWaits)
    .innerJoin(generations, eq(generations.id, schema.generationWaits.generationId))
    .where(and(eq(schema.generationWaits.sourceGenerationId, id), inArray(generations.status, ["queued", "running", "finalizing"])))
    .limit(1);
  if (waiting.length) throw new InputError("Another job is still waiting on this one. Delete it once that job has finished.");

  const files = await db().select({ id: assets.id, key: assets.storageKey }).from(assets).where(eq(assets.generationId, id));
  const fileIds = files.map((f) => f.id);
  if (fileIds.length) {
    const [avatar] = await db()
      .select({ name: schema.avatars.name })
      .from(schema.avatars)
      .leftJoin(schema.avatarImages, eq(schema.avatarImages.avatarId, schema.avatars.id))
      .where(or(inArray(schema.avatars.portraitAssetId, fileIds), inArray(schema.avatarImages.assetId, fileIds)))
      .limit(1);
    if (avatar) throw new InputError(`This is an image of the avatar “${avatar.name}”. Remove it from that avatar first.`);
    const [character] = await db()
      .select({ name: schema.characters.name })
      .from(schema.characterImages)
      .innerJoin(schema.characters, eq(schema.characters.id, schema.characterImages.characterId))
      .where(inArray(schema.characterImages.assetId, fileIds))
      .limit(1);
    if (character) throw new InputError(`This is a reference photo of the character “${character.name}”. Remove it there first.`);
  }

  const [row] = await db().select({ inputs: generations.inputs }).from(generations).where(eq(generations.id, id));
  const kept = Array.isArray(row?.inputs.sourceFiles) ? (row.inputs.sourceFiles as string[]) : [];
  await db().delete(generations).where(eq(generations.id, id)); // cascades assets, waits, folder links
  for (const key of [...files.map((f) => f.key), ...kept]) await deleteObject(key);
  const { forgetNotifications } = await import("@/lib/notifications");
  await forgetNotifications([`generation:${id}`]);
}

/**
 * Deletes every failed Library item, with the same checks as deleting one. Items those checks refuse
 * (another job waits on it, its file is an avatar's portrait…) are kept and counted as skipped.
 */
export async function deleteFailedGenerations(): Promise<{ deleted: number; skipped: number }> {
  const failed = await db().select({ id: generations.id }).from(generations).where(eq(generations.status, "failed"));
  let deleted = 0;
  let skipped = 0;
  for (const { id } of failed) {
    try {
      await deleteGeneration(id);
      deleted++;
    } catch (e) {
      if (!(e instanceof InputError)) throw e;
      skipped++;
    }
  }
  return { deleted, skipped };
}

/**
 * Moves items into the person's private library (`private: true`) or back to the shared Library.
 * Only shared items can be made private, and only their owner can share a private item again.
 * Returns how many items moved.
 */
export async function setPrivate(user: User, raw: unknown): Promise<number> {
  const p = z.object({ ids: z.array(z.string().uuid()).min(1).max(200), private: z.boolean() }).safeParse(raw);
  if (!p.success) throw new InputError("Pick at least one item");
  const { ids, private: makePrivate } = p.data;
  const moved = await db()
    .update(generations)
    .set({ privateTo: makePrivate ? user.id : null })
    .where(and(inArray(generations.id, ids), makePrivate ? isNull(generations.privateTo) : eq(generations.privateTo, user.id)))
    .returning({ id: generations.id });
  return moved.length;
}
