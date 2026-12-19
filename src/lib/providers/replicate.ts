import type { ImageSize } from "@/lib/pricing";
import { secret } from "@/lib/secrets";
import { extForContentType } from "@/lib/storage";
import { promptWithCharacter, type ImageInputs, type ModelProvider, type ProviderResult, type StartImage } from "./types";

// Replicate predictions API, used for FLUX dev with a character's LoRA weights, and for talking
// clips (replicate.com/prunaai/p-video-avatar, inputs checked 2026-12-10).
// Model: replicate.com/black-forest-labs/flux-dev-lora (inputs checked 2026-12-04).
// lora_weights takes any .safetensors URL, so weights trained on fal work as they are.
// The owner asked for no safety filter: disable_safety_checker is sent on every request.

const API = "https://api.replicate.com/v1";

type Prediction = {
  id: string;
  status: "starting" | "processing" | "succeeded" | "failed" | "canceled";
  output?: string[] | string | null;
  error?: string | null;
};

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${secret("REPLICATE_API_TOKEN")}`, "Content-Type": "application/json", ...init?.headers },
  });
  const text = await res.text();
  let body: { detail?: string; title?: string } & Record<string, unknown> = {};
  try {
    body = JSON.parse(text);
  } catch {
    // not JSON; the status line is the message
  }
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new Error("Replicate rejected the API token. Check it on the Keys page.");
    if (res.status === 402) throw new Error("Replicate needs billing set up or more credit on the account.");
    throw new Error(`Replicate: ${body.detail ?? body.title ?? `${res.status} ${res.statusText}`}`);
  }
  return body as T;
}

/** fal-style size presets (what the image form offers) → Replicate's aspect ratio and megapixels. */
// The 360° panorama size has no Replicate equivalent: only the fal panorama model offers it.
const SIZES: Record<Exclude<ImageSize, "panorama_2_1">, { aspect_ratio: string; megapixels: "1" | "0.25" }> = {
  square_hd: { aspect_ratio: "1:1", megapixels: "1" },
  square: { aspect_ratio: "1:1", megapixels: "0.25" },
  portrait_4_3: { aspect_ratio: "3:4", megapixels: "1" },
  portrait_16_9: { aspect_ratio: "9:16", megapixels: "1" },
  landscape_4_3: { aspect_ratio: "4:3", megapixels: "1" },
  landscape_16_9: { aspect_ratio: "16:9", megapixels: "1" },
};

export function toReplicateInput(i: ImageInputs) {
  // Two LoRA slots: the character's (or the first added one) and one extra.
  const loras = [...(i.loraUrl ? [{ url: i.loraUrl, scale: i.loraScale ?? 1 }] : []), ...(i.extraLoras ?? [])];
  if (!loras.length) throw new Error("No LoRA weights for this image");
  if (loras.length > 2) throw new Error("Replicate's FLUX LoRA model takes at most 2 LoRAs");
  const size = SIZES[(i.imageSize ?? "square_hd") as keyof typeof SIZES] ?? SIZES.square_hd;
  return {
    prompt: promptWithCharacter(i),
    ...size,
    num_outputs: i.numImages,
    lora_weights: loras[0].url,
    lora_scale: loras[0].scale,
    ...(loras[1] ? { extra_lora: loras[1].url, extra_lora_scale: loras[1].scale } : {}),
    num_inference_steps: 28,
    go_fast: false, // go_fast quantizes the model and multiplies lora_scale by 1.5
    output_format: "png",
    disable_safety_checker: true,
  };
}

/** Uploads a file to Replicate's Files API; predictions take the returned URL as an input. */
async function uploadFile(f: StartImage, name: string): Promise<string> {
  const body = new FormData();
  body.append("content", new Blob([new Uint8Array(f.data)], { type: f.contentType }), name);
  const res = await fetch(`${API}/files`, { method: "POST", headers: { Authorization: `Bearer ${secret("REPLICATE_API_TOKEN")}` }, body });
  const data = (await res.json().catch(() => ({}))) as { urls?: { get?: string }; detail?: string };
  if (!res.ok || !data.urls?.get) throw new Error(`Replicate couldn't take the ${name}: ${data.detail ?? `${res.status} ${res.statusText}`}`);
  return data.urls.get;
}

/** FLUX Fill dev (replicate.com/black-forest-labs/flux-fill-dev, inputs checked 2026-12-07): white mask = redraw. */
export function toReplicateFillInput(i: ImageInputs, image: string, mask: string) {
  return {
    prompt: i.prompt,
    image,
    mask,
    megapixels: "match_input",
    num_outputs: 1,
    output_format: "png",
    num_inference_steps: 28,
    guidance: 30,
    disable_safety_checker: true,
  };
}

export const replicateProvider: ModelProvider = {
  name: "Replicate",
  configured: () => Boolean(secret("REPLICATE_API_TOKEN")),

  async submit(model, inputs, { referenceImages, mask, startImage, audio }) {
    if (model.kind !== "image" && model.kind !== "lipsync") throw new Error(`Replicate here only runs image and talking-clip models, not ${model.kind}`);
    let input: Record<string, unknown>;
    if (model.kind === "lipsync") {
      if (!startImage || !audio) throw new Error("A talking clip needs a face image and a voice track");
      const [image, voice] = await Promise.all([
        uploadFile(startImage, `face.${extForContentType(startImage.contentType)}`),
        uploadFile(audio, `voice.${extForContentType(audio.contentType)}`),
      ]);
      input = { image, audio: voice, resolution: "720p" };
    } else if (model.capabilities.requiresMask) {
      const image = referenceImages?.[0];
      if (!image || !mask) throw new Error("Inpainting needs the image and the painted area");
      const [imageUrl, maskUrl] = await Promise.all([uploadFile(image, "image"), uploadFile(mask, "mask")]);
      input = toReplicateFillInput(inputs as ImageInputs, imageUrl, maskUrl);
    } else {
      input = toReplicateInput(inputs as ImageInputs);
    }
    const p = await call<Prediction>(`/models/${model.endpoint}/predictions`, {
      method: "POST",
      body: JSON.stringify({ input }),
    });
    return { jobId: p.id };
  },

  async check(_model, jobId) {
    const p = await call<Prediction>(`/predictions/${encodeURIComponent(jobId)}`);
    if (p.status === "succeeded") return { state: "done" };
    if (p.status === "failed" || p.status === "canceled") return { state: "failed", error: p.error ? `Replicate: ${p.error}` : `Replicate ${p.status} the job` };
    return { state: "pending" };
  },

  async result(model, jobId): Promise<ProviderResult> {
    const p = await call<Prediction>(`/predictions/${encodeURIComponent(jobId)}`);
    const urls = Array.isArray(p.output) ? p.output : p.output ? [p.output] : [];
    const video = model.kind === "lipsync";
    if (!urls.length) throw new Error(`Replicate returned no ${video ? "video" : "images"}`);
    return { outputs: urls.map((url) => ({ url, contentType: video ? "video/mp4" : "image/png" })) };
  },
};
