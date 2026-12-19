import { createFalClient, type FalClient } from "@fal-ai/client";
import type { Model } from "@/db/schema";
import { FAL_SIZE_PRESETS, IMAGE_SIZES, type ImageSize } from "@/lib/pricing";
import { secret } from "@/lib/secrets";
import {
  promptWithCharacter,
  type ImageInputs,
  type ModelProvider,
  type ProviderResult,
  type StartImage,
  type TrainingInputs,
  type TtsInputs,
  type VideoInputs,
} from "./types";

// fal.ai queue API adapter. Input field names come from each endpoint's OpenAPI schema
// (fetched 2026-12-01); they differ per model family, hence the mappers below.

let client: FalClient | undefined;
let clientKey: string | undefined;
function fal(): FalClient {
  // Rebuild the client when the key is changed on the Keys page.
  const key = secret("FAL_KEY");
  if (!client || clientKey !== key) {
    client = createFalClient({ credentials: key });
    clientKey = key;
  }
  return client;
}

/**
 * fal uses separate endpoints for image-to-video and for reference images (edit);
 * status/result calls must use the same endpoint as the submit.
 */
export function falEndpoint(model: Model, inputs: Record<string, unknown>): string {
  const img = inputs as ImageInputs;
  if (model.kind === "image" && (img.characterId || img.inputImageAssetIds?.length) && model.capabilities.supportsReferences) {
    if (!model.capabilities.referenceEndpoint) throw new Error(`${model.name} has no reference-image endpoint`);
    return model.capabilities.referenceEndpoint;
  }
  const hasStart = Boolean((inputs as VideoInputs).startAssetId);
  if (hasStart && (inputs as VideoInputs).endAssetId && model.capabilities.endImageEndpoint) return model.capabilities.endImageEndpoint;
  if (hasStart) {
    if (!model.capabilities.startImageEndpoint) throw new Error(`${model.name} has no image-to-video endpoint`);
    return model.capabilities.startImageEndpoint;
  }
  return model.endpoint;
}

type Family =
  | "lora-train"
  | "lora-portrait-train"
  | "flux-lora"
  | "flux"
  | "flux-fill"
  | "kontext"
  | "seedream-edit"
  | "recraft-upscale"
  | "bria-remove-background"
  | "nano-banana"
  | "kling"
  | "veo"
  | "wan"
  | "kling-4"
  | "happy-wan"
  | "minimax-h3"
  | "kokoro"
  | "elevenlabs"
  | "heygen-avatar"
  | "kling-avatar";

function family(model: Model): Family {
  const e = model.endpoint;
  if (e.startsWith("fal-ai/kokoro/")) return "kokoro";
  if (e.startsWith("fal-ai/elevenlabs/tts/")) return "elevenlabs";
  if (e.startsWith("heygen/avatar-6")) return "heygen-avatar";
  if (e.includes("ai-avatar")) return "kling-avatar"; // before the general Kling check below
  // Order matters: both of these also start with "fal-ai/flux".
  if (e === "fal-ai/flux-lora-fast-training") return "lora-train";
  if (e === "fal-ai/flux-lora-portrait-trainer") return "lora-portrait-train";
  if (e === "fal-ai/flux-lora") return "flux-lora";
  if (e === "fal-ai/flux-pro/v1/fill") return "flux-fill";
  if (e.startsWith("fal-ai/flux-pro/kontext")) return "kontext";
  if (e.startsWith("fal-ai/bytedance/seedream/") && e.endsWith("/edit")) return "seedream-edit";
  if (e === "fal-ai/recraft/upscale/crisp") return "recraft-upscale";
  if (e === "fal-ai/bria/background/remove") return "bria-remove-background";
  if (e.startsWith("fal-ai/flux")) return "flux";
  if (e.startsWith("fal-ai/nano-banana")) return "nano-banana";
  if (e.startsWith("fal-ai/kling-video")) return "kling";
  if (e.startsWith("fal-ai/veo")) return "veo";
  if (e.startsWith("wan/")) return "wan";
  if (e.startsWith("kling/v4/")) return "kling-4";
  if (e.startsWith("alibaba/happy-wan/")) return "happy-wan";
  if (e.startsWith("minimax/h3/")) return "minimax-h3";
  throw new Error(`No fal input mapping for ${e}`);
}

/** fal takes its own presets by name and any other size as { width, height }. */
function falImageSize(size: string | undefined) {
  if (!size || (FAL_SIZE_PRESETS as string[]).includes(size)) return size;
  const wh = IMAGE_SIZES[size as ImageSize];
  return wh ? { width: wh[0], height: wh[1] } : size;
}

/** Builds the request body for this model. Exported for tests. */
export function toFalInput(
  model: Model,
  inputs: Record<string, unknown>,
  startImageUrl?: string,
  referenceUrls?: string[],
  archiveUrl?: string,
  audioUrl?: string,
  maskUrl?: string,
  endImageUrl?: string,
) {
  const f = family(model);
  if (f === "kokoro" || f === "elevenlabs") {
    const t = inputs as TtsInputs;
    // Kokoro calls the text "prompt"; ElevenLabs calls it "text".
    return f === "kokoro"
      ? { prompt: t.text, voice: t.voice, speed: t.speed ?? 1 }
      : { text: t.text, voice: t.voice, ...(t.speed ? { speed: t.speed } : {}) };
  }
  if (f === "heygen-avatar" || f === "kling-avatar") {
    if (!startImageUrl || !audioUrl) throw new Error("A talking clip needs a face image and a voice track");
    return f === "heygen-avatar"
      ? { image_url: startImageUrl, audio_url: audioUrl, resolution: "1080p" }
      : { image_url: startImageUrl, audio_url: audioUrl };
  }
  if (f === "lora-train") {
    const t = inputs as TrainingInputs;
    if (!archiveUrl) throw new Error("Training needs the photo archive");
    // create_masks: fal weights the training loss with a face mask for people.
    return { images_data_url: archiveUrl, trigger_word: t.triggerWord, steps: t.steps, create_masks: true };
  }
  if (f === "lora-portrait-train") {
    const t = inputs as TrainingInputs;
    if (!archiveUrl) throw new Error("Training needs the photo archive");
    // subject_crop: fal crops each photo to the person, so full-length shots still teach the face.
    // With no caption files in the zip, the trigger phrase is each photo's caption.
    return { images_data_url: archiveUrl, trigger_phrase: t.triggerWord, steps: t.steps, subject_crop: true, multiresolution_training: true };
  }
  if (f === "flux-lora") {
    const i = inputs as ImageInputs;
    // The character's own LoRA first, then any added from Civitai / Hugging Face.
    const built = model.capabilities.builtInLora;
    const loras = [
      ...(built ? [{ path: built.url, scale: built.scale }] : []),
      ...(i.loraUrl ? [{ path: i.loraUrl, scale: i.loraScale ?? 1 }] : []),
      ...(i.extraLoras ?? []).map((l) => ({ path: l.url, scale: l.scale })),
    ];
    if (!loras.length) throw new Error("No LoRA weights for this image");
    const prompt = promptWithCharacter(i);
    return {
      // A built-in LoRA's trigger phrase leads the prompt, unless the prompt already has it.
      prompt: built && !prompt.toLowerCase().includes(built.trigger) ? `${built.trigger}, ${prompt}` : prompt,
      image_size: falImageSize(i.imageSize ?? undefined),
      num_images: i.numImages,
      loras,
      // Off at the owner's request: fal's checker blacks out flagged images (and still bills them).
      enable_safety_checker: false,
    };
  }
  if (f === "flux-fill") {
    const i = inputs as ImageInputs;
    if (!referenceUrls?.[0] || !maskUrl) throw new Error("Inpainting needs the image and the painted mask");
    // Most permissive tolerance, in line with the safety checker being off elsewhere (owner's request).
    return { prompt: i.prompt, image_url: referenceUrls[0], mask_url: maskUrl, num_images: 1, output_format: "png", safety_tolerance: "6" };
  }
  if (f === "recraft-upscale" || f === "bria-remove-background") {
    // One-step tools: just the image. No prompt (Bria charges more with one).
    if (!referenceUrls?.[0]) throw new Error("This tool works on one image: send it");
    return f === "recraft-upscale" ? { image_url: referenceUrls[0], enable_safety_checker: false } : { image_url: referenceUrls[0] };
  }
  if (f === "kontext" || f === "seedream-edit") {
    const i = inputs as ImageInputs;
    if (!referenceUrls?.length) throw new Error("This model edits an image: send one");
    // No aspect ratio or size: both keep the input's shape. Filters at their most permissive (owner's request).
    return f === "kontext"
      ? { prompt: i.prompt, image_url: referenceUrls[0], num_images: 1, output_format: "png", safety_tolerance: "6" }
      : { prompt: i.prompt, image_urls: referenceUrls, num_images: 1, image_size: "auto_2K", enable_safety_checker: false };
  }
  if (f === "flux" || f === "nano-banana") {
    const i = inputs as ImageInputs;
    // Safety checker off at the owner's request (see flux-lora above).
    if (f === "flux") return { prompt: i.prompt, image_size: i.imageSize, num_images: i.numImages, enable_safety_checker: false };
    return {
      prompt: promptWithCharacter(i),
      aspect_ratio: i.aspectRatio,
      num_images: i.numImages,
      ...(referenceUrls?.length ? { image_urls: referenceUrls } : {}),
    };
  }

  const v = inputs as VideoInputs;
  const i2v = Boolean(startImageUrl);
  switch (f) {
    case "kling": // duration "3".."15"; start_image_url; no aspect_ratio on image-to-video; no resolution
      return {
        prompt: v.prompt,
        duration: String(v.duration),
        generate_audio: v.generateAudio,
        ...(i2v ? { start_image_url: startImageUrl } : { aspect_ratio: v.ratio }),
        ...(i2v && endImageUrl ? { end_image_url: endImageUrl } : {}),
      };
    case "veo": // duration "4s" | "6s" | "8s"; image_url; aspect_ratio "auto" with a start image
      return {
        prompt: v.prompt,
        duration: `${v.duration}s`,
        resolution: v.resolution,
        generate_audio: v.generateAudio,
        aspect_ratio: i2v ? "auto" : v.ratio,
        // First and last frame use a separate endpoint with its own field names.
        ...(i2v && endImageUrl ? { first_frame_url: startImageUrl, last_frame_url: endImageUrl } : i2v ? { image_url: startImageUrl } : {}),
      };
    case "wan": // duration "5" | "10" | "15"; no audio toggle; no aspect_ratio on image-to-video
      return {
        prompt: v.prompt,
        duration: String(v.duration),
        resolution: v.resolution,
        ...(i2v ? { image_url: startImageUrl } : { aspect_ratio: v.ratio }),
      };
    // The three below: schemas fetched 2026-12-10. Duration is a whole number of seconds, not a string.
    case "kling-4": // no audio toggle; no aspect_ratio on image-to-video
      return {
        prompt: v.prompt,
        duration: v.duration,
        resolution: v.resolution,
        ...(i2v ? { start_image_url: startImageUrl } : { aspect_ratio: v.ratio }),
        ...(i2v && endImageUrl ? { end_image_url: endImageUrl } : {}),
      };
    case "happy-wan": // aspect_ratio "adaptive" follows the start image
      return {
        prompt: v.prompt,
        duration: v.duration,
        resolution: v.resolution,
        audio: v.generateAudio,
        aspect_ratio: i2v ? "adaptive" : v.ratio,
        ...(i2v ? { start_image_url: startImageUrl } : {}),
        ...(i2v && endImageUrl ? { end_image_url: endImageUrl } : {}),
      };
    case "minimax-h3": // no audio toggle; no aspect_ratio on image-to-video
      return {
        prompt: v.prompt,
        duration: v.duration,
        resolution: v.resolution,
        ...(i2v ? { image_url: startImageUrl } : { aspect_ratio: v.ratio }),
        ...(i2v && endImageUrl ? { end_image_url: endImageUrl } : {}),
      };
  }
}

/** Runs a fal endpoint to completion (queue, then result) for a step inside another job. */
export async function falRun<T>(endpoint: string, input: Record<string, unknown>): Promise<T> {
  const res = await withFalErrors(() => fal().subscribe(endpoint, { input, logs: false }));
  return res.data as T;
}

/** Uploads bytes to fal's storage and returns a URL fal's models can read. */
export async function uploadToFal(file: StartImage, name?: string): Promise<string> {
  return uploadStartImage(file, name);
}

async function uploadStartImage(img: StartImage, name?: string): Promise<string> {
  // fal's own storage gives the model a URL it can fetch, without exposing our server.
  // Wrapped so a refusal says why (e.g. an exhausted balance) instead of just "Forbidden".
  // A name keeps the file's extension in the link (some loaders go by it, e.g. .safetensors).
  const bytes = [new Uint8Array(img.data)];
  const file = name ? new File(bytes, name, { type: img.contentType }) : new Blob(bytes, { type: img.contentType });
  return withFalErrors(() => fal().storage.upload(file));
}

/**
 * Turns fal's error into a readable message. fal's ApiError carries the reason in
 * body.detail[] (e.g. type "no_media_generated"); the bare message is just "Unprocessable Entity".
 */
export function falErrorMessage(e: unknown): string {
  const err = e as { status?: number; message?: string; body?: { detail?: unknown } };
  const detail = err?.body?.detail;
  const first = Array.isArray(detail) ? (detail[0] as { msg?: string; type?: string }) : null;
  if (first?.type === "no_media_generated") {
    return "The model returned no image for this prompt. Try a more descriptive prompt; very short ones like \"test\" often do this.";
  }
  if (first?.msg) return `${first.msg}${first.type ? ` (${first.type})` : ""}`;
  if (typeof detail === "string") return detail;
  if (err?.status === 401 || err?.status === 403) return "fal rejected the API key. Check it on the Keys page.";
  return err?.message ?? String(e);
}

/** Runs a fal call and rethrows with fal's readable reason. */
async function withFalErrors<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw new Error(falErrorMessage(e));
  }
}

type FalImage = { url: string; width?: number; height?: number; content_type?: string };
type FalVideo = { url: string; content_type?: string; width?: number; height?: number; duration?: number };

export const falProvider: ModelProvider = {
  name: "fal",
  configured: () => Boolean(secret("FAL_KEY")),

  async submit(model, inputs, { webhookUrl, startImage, endImage, referenceImages, trainingArchive, audio, mask }) {
    const startUrl = startImage ? await uploadStartImage(startImage) : undefined;
    const endUrl = startImage && endImage ? await uploadStartImage(endImage) : undefined;
    const refUrls = referenceImages ? await Promise.all(referenceImages.map((img) => uploadStartImage(img))) : undefined;
    const archiveUrl = trainingArchive ? await uploadStartImage(trainingArchive) : undefined;
    const audioUrl = audio ? await uploadStartImage(audio) : undefined;
    const maskUrl = mask ? await uploadStartImage(mask) : undefined;
    const res = await withFalErrors(() =>
      fal().queue.submit(falEndpoint(model, inputs), {
        input: toFalInput(model, inputs, startUrl, refUrls, archiveUrl, audioUrl, maskUrl, endUrl),
        webhookUrl,
      }),
    );
    return { jobId: res.request_id };
  },

  async check(model, jobId, inputs) {
    const s = await withFalErrors(() => fal().queue.status(falEndpoint(model, inputs), { requestId: jobId, logs: false }));
    // COMPLETED covers both success and failure; result() throws on failure.
    if (s.status === "COMPLETED") return { state: "done" };
    if (s.status === "IN_QUEUE") return { state: "pending", progress: { stage: "queued", position: typeof s.queue_position === "number" ? s.queue_position : undefined } };
    return { state: "pending", progress: { stage: "running" } };
  },

  async result(model, jobId, inputs): Promise<ProviderResult> {
    const res = await withFalErrors(() => fal().queue.result(falEndpoint(model, inputs), { requestId: jobId }));
    const data = res.data as {
      images?: FalImage[];
      video?: FalVideo;
      audio?: { url: string; content_type?: string };
      duration?: number;
      diffusers_lora_file?: { url: string };
    };

    if (model.kind === "tts") {
      if (!data?.audio?.url) throw new Error("fal returned no audio");
      return { outputs: [{ url: data.audio.url, contentType: data.audio.content_type ?? "audio/mpeg" }] };
    }
    if (model.kind === "lipsync") {
      if (!data?.video?.url) throw new Error("fal returned no video");
      const v = data.video;
      // Kling reports the length; HeyGen doesn't (it follows the voice track, measured by the worker).
      return { outputs: [{ url: v.url, contentType: v.content_type ?? "video/mp4", durationS: data.duration ? Math.round(data.duration) : undefined }] };
    }

    if (model.kind === "train") {
      if (!data?.diffusers_lora_file?.url) throw new Error("fal returned no LoRA weights");
      return { outputs: [{ url: data.diffusers_lora_file.url, contentType: "application/octet-stream" }] };
    }

    if (model.kind === "video") {
      if (!data?.video?.url) throw new Error("fal returned no video");
      const v = data.video;
      return {
        outputs: [
          {
            url: v.url,
            contentType: v.content_type ?? "video/mp4",
            width: v.width,
            height: v.height,
            durationS: v.duration ? Math.round(v.duration) : (inputs as VideoInputs).duration,
          },
        ],
      };
    }

    // One-step tools (upscale, background removal) answer with a single "image".
    const single = (res.data as { image?: FalImage }).image;
    const images = data?.images ?? (single?.url ? [single] : []);
    if (images.length === 0) throw new Error("fal returned no images");
    // fal's safety checker returns a black image (and still bills it) for anything it flags.
    const flags = (res.data as { has_nsfw_concepts?: boolean[] }).has_nsfw_concepts ?? [];
    const kept = images.filter((_, i) => !flags[i]);
    return {
      blocked: images.length - kept.length,
      outputs: kept.map((img) => ({
        url: img.url,
        contentType: img.content_type ?? "image/jpeg",
        width: img.width,
        height: img.height,
      })),
    };
  },
};
