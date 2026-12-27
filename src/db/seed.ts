import "dotenv/config";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { sql } from "drizzle-orm";
import { parseRecipe } from "@/lib/apps";
import { db, schema } from "@/db";
import { env } from "@/lib/env";
import { FAL_SIZE_PRESETS } from "@/lib/pricing";

type NewModel = typeof schema.models.$inferInsert;

const ALL_SIZES: string[] = FAL_SIZE_PRESETS; // FLUX image_size presets (not the 360° panorama size)

// ---------- Images (fal). Prices checked on fal.ai model pages. ----------
const IMAGE_MODELS: NewModel[] = [
  {
    id: "flux-schnell",
    provider: "fal",
    endpoint: "fal-ai/flux/schnell",
    kind: "image",
    name: "FLUX.1 schnell",
    description: "Fastest and cheapest. Good for drafts and iterating on prompts.",
    tier: "budget",
    pricing: { unit: "megapixel", usd: 0.003, roundUp: true },
    capabilities: { imageSizes: ALL_SIZES, maxImages: 4 },
    priceSource: "fal.ai/models/fal-ai/flux/schnell — $0.003/MP, rounded up per image (checked 2026-11-28)",
    sortOrder: 10,
  },
  {
    id: "nano-banana",
    provider: "fal",
    endpoint: "fal-ai/nano-banana",
    kind: "image",
    name: "Nano Banana (Gemini 2.5 Flash Image)",
    description: "Google's image model. Strong at following prompts. About $0.04 per image.",
    tier: "budget",
    pricing: { unit: "image", usd: 0.0398 },
    capabilities: {
      aspectRatios: ["1:1", "4:3", "3:2", "16:9", "21:9", "3:4", "2:3", "9:16", "4:5", "5:4"],
      maxImages: 4,
      // Characters: reference photos go to the edit endpoint (same $0.0398 per image).
      supportsReferences: true,
      referenceEndpoint: "fal-ai/nano-banana/edit",
      maxReferences: 4, // our choice; fal states no limit
    },
    priceSource:
      "fal.ai/models/fal-ai/nano-banana and /nano-banana/edit — $0.0398 per image (checked 2026-12-01)",
    sortOrder: 15,
  },
  {
    id: "nano-banana-pro",
    provider: "fal",
    endpoint: "fal-ai/nano-banana-pro",
    kind: "image",
    name: "Nano Banana Pro (Gemini 3 Pro Image)",
    description: "Google's stronger image model: much better at combining several images (outfit swaps, multi-reference edits). About $0.15 per image.",
    tier: "premium",
    pricing: { unit: "image", usd: 0.15 },
    capabilities: {
      aspectRatios: ["1:1", "4:3", "3:2", "16:9", "21:9", "3:4", "2:3", "9:16", "4:5", "5:4"],
      maxImages: 4,
      supportsReferences: true,
      referenceEndpoint: "fal-ai/nano-banana-pro/edit",
      maxReferences: 4, // our engine's limit; fal allows up to 14
    },
    priceSource:
      "fal.ai/models/fal-ai/nano-banana-pro/edit — $0.15 per image at the default 1K resolution; 4K is double (checked 2026-12-04)",
    sortOrder: 16,
  },
  {
    id: "flux-fill",
    provider: "fal",
    endpoint: "fal-ai/flux-pro/v1/fill",
    kind: "image",
    name: "FLUX.1 [pro] Fill (inpainting)",
    description: "Redraws only the part of an image you paint over. Used by Edit image.",
    tier: "budget",
    pricing: { unit: "megapixel", usd: 0.05, roundUp: true },
    capabilities: { requiresMask: true, maxImages: 1 },
    priceSource: "fal.ai/models/fal-ai/flux-pro/v1/fill — $0.05/MP, rounded up (checked 2026-12-07)",
    sortOrder: 17,
  },
  {
    // FLUX Fill dev on Replicate with its safety checker off (fal's Fill blocks even at tolerance 6).
    id: "flux-fill-replicate",
    provider: "replicate",
    endpoint: "black-forest-labs/flux-fill-dev",
    kind: "image",
    name: "FLUX Fill (Replicate, no filter)",
    description: "Redraws only the part of an image you paint over, with no safety filter. $0.04 per image.",
    tier: "budget",
    pricing: { unit: "image", usd: 0.04 },
    capabilities: { requiresMask: true, maxImages: 1 },
    priceSource: "replicate.com/black-forest-labs/flux-fill-dev — $0.04 per output image (checked 2026-12-07)",
    sortOrder: 17,
  },
  {
    id: "recraft-upscale",
    provider: "fal",
    endpoint: "fal-ai/recraft/upscale/crisp",
    kind: "image",
    name: "Recraft Crisp Upscale",
    description: "Makes an image larger and sharper, refining small details and faces. Used by Edit image.",
    tier: "budget",
    pricing: { unit: "image", usd: 0.004 },
    capabilities: { editOnly: true, tool: "upscale", maxImages: 1 },
    priceSource: "fal.ai/models/fal-ai/recraft/upscale/crisp — $0.004 per image (checked 2026-12-08)",
    sortOrder: 18,
  },
  {
    id: "bria-remove-background",
    provider: "fal",
    endpoint: "fal-ai/bria/background/remove",
    kind: "image",
    name: "Bria Background Remove",
    description: "Cuts out the subject and makes the background transparent (PNG). Used by Edit image.",
    tier: "budget",
    pricing: { unit: "image", usd: 0.018 },
    capabilities: { editOnly: true, tool: "remove-background", maxImages: 1 },
    priceSource: "fal.ai/models/fal-ai/bria/background/remove — $0.018 per image without a prompt (checked 2026-12-08)",
    sortOrder: 18,
  },
  {
    id: "flux-kontext",
    provider: "fal",
    endpoint: "fal-ai/flux-pro/kontext",
    kind: "image",
    name: "FLUX.1 Kontext [pro]",
    description: "Edits an image from an instruction while keeping the rest close to the original. Used by Edit image.",
    tier: "budget",
    pricing: { unit: "image", usd: 0.04 },
    capabilities: { editOnly: true, maxImages: 1 },
    priceSource: "fal.ai/models/fal-ai/flux-pro/kontext — $0.04 per image (checked 2026-12-07)",
    sortOrder: 18,
  },
  {
    id: "seedream-edit",
    provider: "fal",
    endpoint: "fal-ai/bytedance/seedream/v4.5/edit",
    kind: "image",
    name: "Seedream 4.5 Edit",
    description: "ByteDance's image editor: instruction edits at about 2K. Used by Edit image.",
    tier: "budget",
    pricing: { unit: "image", usd: 0.04 },
    capabilities: { editOnly: true, maxImages: 1 },
    priceSource: "fal.ai/models/fal-ai/bytedance/seedream/v4.5/edit — $0.04 per edit (checked 2026-12-07)",
    sortOrder: 19,
  },
  {
    id: "flux-dev",
    provider: "fal",
    endpoint: "fal-ai/flux/dev",
    kind: "image",
    name: "FLUX.1 dev",
    description: "Higher quality, about 8× the price of schnell.",
    tier: "premium",
    pricing: { unit: "megapixel", usd: 0.025, roundUp: true },
    capabilities: { imageSizes: ALL_SIZES, maxImages: 4 },
    priceSource: "fal.ai/models/fal-ai/flux/dev — $0.025/MP, rounded up per image (checked 2026-11-28)",
    sortOrder: 20,
  },
];

// ---------- Characters with trained LoRA weights (fal), Phase 2b ----------
const LORA_MODELS: NewModel[] = [
  {
    // Listed first so new training uses it: crops each photo to the person, which suits
    // photo sets with many full-length shots (the fast trainer learned hair but not faces).
    id: "flux-lora-portrait-training",
    provider: "fal",
    endpoint: "fal-ai/flux-lora-portrait-trainer",
    kind: "train",
    name: "FLUX portrait LoRA training",
    description: "Teaches FLUX a character's face, cropping each photo to the person first. 1000 steps ≈ $2.40; 2500 ≈ $6.",
    tier: "premium",
    // "$2.40 for 1,000 requested steps, with a minimum charge of $2.40", ≈ $0.0024 per step above it.
    pricing: { unit: "step", usd: 0.0024 },
    capabilities: { trainingSteps: [1000, 2500] },
    priceSource: "fal.ai/models/fal-ai/flux-lora-portrait-trainer — $2.40 per 1000 steps, $2.40 minimum (checked 2026-12-04)",
    sortOrder: 59,
  },
  {
    id: "flux-lora-training",
    provider: "fal",
    endpoint: "fal-ai/flux-lora-fast-training",
    kind: "train",
    name: "FLUX LoRA training",
    description: "Teaches FLUX a character's face from their photos. 1000 steps ≈ $2; 2000 ≈ $4.",
    tier: "budget",
    // "$2 per training run (scales linearly with steps)", default 1000 steps → $0.002 per step.
    pricing: { unit: "step", usd: 0.002 },
    capabilities: { trainingSteps: [500, 1000, 2000] },
    priceSource: "fal.ai/models/fal-ai/flux-lora-fast-training — $2 per run at the default 1000 steps, linear in steps (checked 2026-12-01)",
    sortOrder: 60,
  },
  {
    id: "flux-lora",
    provider: "fal",
    endpoint: "fal-ai/flux-lora",
    kind: "image",
    name: "FLUX + character LoRA",
    description: "FLUX dev with the character's trained weights. 1024×768 ≈ $0.035; square HD ≈ $0.07.",
    tier: "budget",
    pricing: { unit: "megapixel", usd: 0.035, roundUp: true },
    capabilities: { imageSizes: ALL_SIZES, maxImages: 4, supportsLora: true, requiresLora: true },
    priceSource: "fal.ai/models/fal-ai/flux-lora — $0.035/MP, rounded up per image (checked 2026-12-01)",
    sortOrder: 16,
  },
  {
    // FLUX dev with an equirectangular 360° LoRA always on: 2:1 images that wrap around a 360° viewer.
    id: "flux-360-panorama",
    provider: "fal",
    endpoint: "fal-ai/flux-lora",
    kind: "image",
    name: "360° panorama (FLUX)",
    description: "Equirectangular 360° panoramas (1536×768) from a prompt, with the left and right edges joined, for 360° viewers and VR. FLUX dev with a 360° LoRA. ≈ $0.14 per image.",
    tier: "budget",
    // Two fal calls at $0.035/MP each on the same size: the panorama, then the seam repaint.
    pricing: { unit: "megapixel", usd: 0.07, roundUp: true },
    capabilities: {
      imageSizes: ["panorama_2_1"],
      panorama: true,
      maxImages: 4,
      builtInLora: {
        url: "https://huggingface.co/Akbartus/Flux360-LORA/resolve/main/equirectangular_flux_lora_v3_000003072.safetensors",
        scale: 1,
        trigger: "equirectangular 360 degree panorama",
      },
    },
    priceSource:
      "fal.ai/models/fal-ai/flux-lora and fal-ai/flux-lora-fill — $0.035/MP each, rounded up per image: 1536×768 is 1.18 MP, so 2 MP = $0.07 per call, $0.14 for both (checked 2026-12-19). LoRA: huggingface.co/Akbartus/Flux360-LORA (FLUX.1-dev non-commercial licence)",
    sortOrder: 18,
  },
  {
    // Same LoRA weights, run on Replicate with its safety checker off (fal moderates every prompt).
    id: "flux-lora-replicate",
    provider: "replicate",
    endpoint: "black-forest-labs/flux-dev-lora",
    kind: "image",
    name: "FLUX + character LoRA (Replicate, no filter)",
    description: "FLUX dev with the character's trained weights, run on Replicate with no safety filter. $0.032 per image.",
    tier: "budget",
    pricing: { unit: "image", usd: 0.032 },
    capabilities: { imageSizes: ALL_SIZES, maxImages: 4, supportsLora: true, requiresLora: true },
    priceSource: "replicate.com/black-forest-labs/flux-dev-lora — $0.032 per output image (checked 2026-12-04)",
    sortOrder: 17,
  },
];

// ---------- Voices and talking clips (fal), Phase 3. Prices/fields checked 2026-12-01. ----------
// Kokoro voice ids: 1st letter = accent (a US, b UK), 2nd = f/m, then the name.
const kokoroVoices = (ids: string[]) =>
  ids.map((id) => {
    const accent = id[0] === "a" ? "US" : "UK";
    const who = id[1] === "f" ? "female" : "male";
    const name = id.slice(3);
    return { id, label: `${name[0].toUpperCase()}${name.slice(1)} (${accent}, ${who})` };
  });
const ELEVEN_VOICES = ["Aria", "Roger", "Sarah", "Laura", "Charlie", "George", "Callum", "River", "Liam", "Charlotte", "Alice", "Matilda", "Will", "Jessica", "Eric", "Chris", "Brian", "Daniel", "Lily", "Bill"];

const TALK_MODELS: NewModel[] = [
  {
    id: "kokoro-us",
    provider: "fal",
    endpoint: "fal-ai/kokoro/american-english",
    kind: "tts",
    name: "Kokoro (US English)",
    description: "Cheap, natural voices. 30 s of speech ≈ $0.01.",
    tier: "budget",
    pricing: { unit: "kchar", usd: 0.02 },
    capabilities: {
      voices: kokoroVoices(["af_heart", "af_alloy", "af_aoede", "af_bella", "af_jessica", "af_kore", "af_nicole", "af_nova", "af_river", "af_sarah", "af_sky", "am_adam", "am_echo", "am_eric", "am_fenrir", "am_liam", "am_michael", "am_onyx", "am_puck"]),
      maxChars: 3000, // our limit; fal states none
    },
    priceSource: "fal.ai/models/fal-ai/kokoro/american-english — $0.02 per 1000 characters (checked 2026-12-01)",
    sortOrder: 70,
  },
  {
    id: "kokoro-uk",
    provider: "fal",
    endpoint: "fal-ai/kokoro/british-english",
    kind: "tts",
    name: "Kokoro (UK English)",
    description: "Cheap British voices. 30 s of speech ≈ $0.01.",
    tier: "budget",
    pricing: { unit: "kchar", usd: 0.02 },
    capabilities: {
      voices: kokoroVoices(["bf_alice", "bf_emma", "bf_isabella", "bf_lily", "bm_daniel", "bm_fable", "bm_george", "bm_lewis"]),
      maxChars: 3000,
    },
    priceSource: "fal.ai/models/fal-ai/kokoro/british-english — $0.02 per 1000 characters (checked 2026-12-01)",
    sortOrder: 71,
  },
  {
    id: "elevenlabs-turbo",
    provider: "fal",
    endpoint: "fal-ai/elevenlabs/tts/turbo-v2.5",
    kind: "tts",
    name: "ElevenLabs Turbo v2.5",
    description: "More expressive voices, 2.5× Kokoro's price. 30 s of speech ≈ $0.02.",
    tier: "premium",
    pricing: { unit: "kchar", usd: 0.05 },
    capabilities: { voices: ELEVEN_VOICES.map((v) => ({ id: v, label: v })), maxChars: 3000 },
    priceSource: "fal.ai/models/fal-ai/elevenlabs/tts/turbo-v2.5 — $0.05 per 1000 characters (checked 2026-12-01)",
    sortOrder: 72,
  },
  // ElevenLabs direct (needs ELEVENLABS_API_KEY). Voices come live from the account,
  // including cloned ones, so none are listed here.
  {
    id: "eleven-v4",
    provider: "elevenlabs",
    endpoint: "eleven_v4",
    kind: "tts",
    name: "ElevenLabs v4",
    description: "Most expressive ElevenLabs voices, including your cloned ones. 30 s of speech ≈ $0.04.",
    tier: "premium",
    pricing: { unit: "kchar", usd: 0.08 },
    capabilities: { voices: [], maxChars: 10000 },
    priceSource: "elevenlabs.io/pricing/api — Eleven v4 $0.08 per 1000 characters, same on every plan (checked December 2026)",
    sortOrder: 73,
  },
  {
    id: "eleven-v4-turbo",
    provider: "elevenlabs",
    endpoint: "eleven_v4_turbo",
    kind: "tts",
    name: "ElevenLabs v4 Turbo",
    description: "Faster, half the price of v4, your ElevenLabs voices. 30 s of speech ≈ $0.02.",
    tier: "budget",
    pricing: { unit: "kchar", usd: 0.04 },
    capabilities: { voices: [], maxChars: 10000 }, // our limit
    priceSource: "elevenlabs.io/pricing/api — Eleven v4 Turbo $0.04 per 1000 characters (checked December 2026)",
    sortOrder: 74,
  },
  {
    id: "eleven-v3",
    provider: "elevenlabs",
    endpoint: "eleven_v3",
    kind: "tts",
    name: "ElevenLabs v3",
    description: "Previous expressive model, your ElevenLabs voices. 30 s of speech ≈ $0.04.",
    tier: "premium",
    pricing: { unit: "kchar", usd: 0.08 },
    capabilities: { voices: [], maxChars: 5000 },
    priceSource: "elevenlabs.io/pricing/api — Eleven v3 $0.08 per 1000 characters, 5,000-character limit (checked December 2026)",
    sortOrder: 75,
  },
  {
    id: "p-video-avatar",
    provider: "replicate",
    endpoint: "prunaai/p-video-avatar",
    kind: "lipsync",
    name: "P-Video-Avatar",
    description: "Photo + voice → talking video, 720p. The cheapest and quick: $0.025 per second (20 s ≈ $0.50).",
    tier: "budget",
    pricing: { unit: "second", usd: 0.025 },
    capabilities: { maxSeconds: 60 }, // our limit; Replicate states none
    priceSource: "replicate.com/prunaai/p-video-avatar — $0.025/s at 720p, length follows the audio (checked 2026-12-10)",
    sortOrder: 79, // first, so it's the default
  },
  {
    id: "heygen-avatar-6-turbo",
    provider: "fal",
    endpoint: "heygen/avatar-6/turbo/image-to-video",
    kind: "lipsync",
    name: "HeyGen Avatar 6 Turbo",
    description: "Photo + voice → talking video, 1080p. $0.05 per second (20 s ≈ $1.00).",
    tier: "budget",
    pricing: { unit: "second", usd: 0.05 },
    capabilities: { maxSeconds: 60 }, // our limit; fal states none
    priceSource: "fal.ai/models/heygen/avatar-6/turbo/image-to-video — $0.05/s at 1080p, length follows the audio (checked 2026-12-01)",
    sortOrder: 80,
  },
  {
    id: "kling-ai-avatar",
    provider: "fal",
    endpoint: "fal-ai/kling-video/v1/standard/ai-avatar",
    kind: "lipsync",
    name: "Kling AI Avatar (standard)",
    description: "Photo + voice → talking video. $0.0562 per second (20 s ≈ $1.12).",
    tier: "budget",
    pricing: { unit: "second", usd: 0.0562 },
    capabilities: { maxSeconds: 60 },
    priceSource: "fal.ai/models/fal-ai/kling-video/v1/standard/ai-avatar — $0.0562 per second (checked 2026-12-01)",
    sortOrder: 81,
  },
];

// ---------- Video (fal). Field names from each endpoint's OpenAPI schema, 2026-12-01. ----------
const FAL_VIDEO_MODELS: NewModel[] = [
  {
    id: "veo-3-1-lite",
    provider: "fal",
    endpoint: "fal-ai/veo3.1/lite",
    kind: "video",
    name: "Veo 3.1 Lite",
    description: "Google Veo, cheapest tier. 4 s at 720p with sound ≈ $0.20.",
    tier: "budget",
    pricing: {
      unit: "second",
      usd: 0.05,
      rates: [
        { resolution: "720p", audio: true, usd: 0.05 },
        { resolution: "720p", audio: false, usd: 0.03 },
        { resolution: "1080p", audio: true, usd: 0.08 },
        { resolution: "1080p", audio: false, usd: 0.05 },
      ],
    },
    capabilities: {
      resolutions: ["720p", "1080p"],
      ratios: ["16:9", "9:16"],
      durations: [4, 6, 8],
      supportsAudio: true,
      supportsStartImage: true,
      startImageEndpoint: "fal-ai/veo3.1/lite/image-to-video",
      supportsEndImage: true,
      endImageEndpoint: "fal-ai/veo3.1/lite/first-last-frame-to-video",
      startImageForcesRatio: true,
    },
    priceSource: "fal.ai/models/fal-ai/veo3.1/lite — $0.05/s 720p+audio, $0.03 without; $0.08/$0.05 at 1080p (checked 2026-12-01)",
    sortOrder: 40,
  },
  {
    id: "kling-3-standard",
    provider: "fal",
    endpoint: "fal-ai/kling-video/v3/standard/text-to-video",
    kind: "video",
    name: "Kling 3.0 Standard",
    description: "Kling at 720p-class quality. 5 s with sound ≈ $0.63. Same price as Kling's own API.",
    tier: "budget",
    pricing: {
      unit: "second",
      usd: 0.084,
      rates: [
        { audio: true, usd: 0.126 },
        { audio: false, usd: 0.084 },
      ],
    },
    capabilities: {
      ratios: ["16:9", "9:16", "1:1"],
      minDuration: 3,
      maxDuration: 15,
      supportsAudio: true,
      supportsStartImage: true,
      startImageEndpoint: "fal-ai/kling-video/v3/standard/image-to-video",
      supportsEndImage: true,
      startImageForcesRatio: true,
    },
    priceSource: "fal.ai/models/fal-ai/kling-video/v3/standard/text-to-video — $0.084/s audio off, $0.126/s audio on (checked 2026-12-01)",
    sortOrder: 41,
  },
  {
    id: "wan-2-6",
    provider: "fal",
    endpoint: "wan/v2.6/text-to-video",
    kind: "video",
    name: "Wan 2.6",
    description: "Alibaba Wan. No sound option. 5 s at 720p ≈ $0.50.",
    tier: "budget",
    pricing: {
      unit: "second",
      usd: 0.1,
      rates: [
        { resolution: "720p", usd: 0.1 },
        { resolution: "1080p", usd: 0.15 },
      ],
    },
    capabilities: {
      resolutions: ["720p", "1080p"],
      ratios: ["16:9", "9:16", "1:1", "4:3", "3:4"],
      durations: [5, 10, 15],
      supportsAudio: false,
      supportsStartImage: true,
      startImageEndpoint: "wan/v2.6/image-to-video",
      startImageForcesRatio: true,
    },
    priceSource: "fal.ai/models/wan/v2.6/text-to-video — $0.10/s 720p, $0.15/s 1080p (checked 2026-12-01)",
    sortOrder: 42,
  },
  {
    id: "happy-wan",
    provider: "fal",
    endpoint: "alibaba/happy-wan/text-to-video",
    kind: "video",
    name: "HappyWan",
    description: "Alibaba's newest (December 2026). Clips up to 45 s, sound at no extra cost. 5 s at 720p ≈ $0.50.",
    tier: "budget",
    pricing: {
      unit: "second",
      usd: 0.1,
      rates: [
        { resolution: "720p", usd: 0.1 },
        { resolution: "1080p", usd: 0.2 },
        { resolution: "480p", usd: 0.05 },
      ],
    },
    capabilities: {
      resolutions: ["720p", "1080p", "480p"], // the first is the default
      ratios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
      minDuration: 2,
      maxDuration: 45,
      supportsAudio: true,
      supportsStartImage: true,
      startImageEndpoint: "alibaba/happy-wan/image-to-video",
      supportsEndImage: true,
      startImageForcesRatio: true,
    },
    priceSource: "fal.ai/models/alibaba/happy-wan/text-to-video — $0.05/s 480p, $0.10/s 720p, $0.20/s 1080p, audio included; fal advertises 50% off until 2026-12-14, not counted here (checked 2026-12-10)",
    sortOrder: 43,
  },
  {
    id: "minimax-h3",
    provider: "fal",
    endpoint: "minimax/h3/text-to-video",
    kind: "video",
    name: "MiniMax H3",
    description: "From the makers of Hailuo, low price. 5 s at 768P ≈ $0.30; 2K and 4K are upscaled. Sound can't be switched off.",
    tier: "budget",
    pricing: {
      unit: "second",
      usd: 0.06,
      rates: [
        { resolution: "768P", usd: 0.06 },
        { resolution: "480P", usd: 0.05 },
        { resolution: "2K", usd: 0.13 },
        { resolution: "4K", usd: 0.16 },
      ],
    },
    capabilities: {
      resolutions: ["768P", "480P", "2K", "4K"], // fal's own spelling; the first is the default
      ratios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
      minDuration: 5,
      maxDuration: 15,
      alwaysAudio: true,
      supportsStartImage: true,
      startImageEndpoint: "minimax/h3/image-to-video",
      supportsEndImage: true,
      startImageForcesRatio: true,
    },
    priceSource: "fal.ai/models/minimax/h3/text-to-video — $0.05/s 480p, $0.06/s 768p, $0.13/s 2K, $0.16/s 4K (checked 2026-12-10)",
    sortOrder: 44,
  },
  {
    id: "kling-4",
    provider: "fal",
    endpoint: "kling/v4/text-to-video",
    kind: "video",
    name: "Kling 4.0",
    description: "Kling's newest, up to 30 s and 4K. 5 s at 720p ≈ $0.79. Sound can't be switched off.",
    tier: "premium",
    pricing: {
      unit: "second",
      usd: 0.157,
      rates: [
        { resolution: "720p", usd: 0.157 },
        { resolution: "1080p", usd: 0.235 },
        { resolution: "4k", usd: 0.549 },
      ],
    },
    capabilities: {
      resolutions: ["720p", "1080p", "4k"],
      ratios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
      minDuration: 3,
      maxDuration: 30,
      alwaysAudio: true,
      supportsStartImage: true,
      startImageEndpoint: "kling/v4/image-to-video",
      supportsEndImage: true,
      startImageForcesRatio: true,
    },
    priceSource: "fal.ai/models/kling/v4/text-to-video — $0.157/s 720p, $0.235/s 1080p, $0.549/s 4K, no HDR (checked 2026-12-10)",
    sortOrder: 49,
  },
  {
    id: "veo-3-1-fast",
    provider: "fal",
    endpoint: "fal-ai/veo3.1/fast",
    kind: "video",
    name: "Veo 3.1 Fast",
    description: "Better Veo quality. 4 s with sound ≈ $0.60. Direct from Google (Vertex) is about a third cheaper.",
    tier: "premium",
    pricing: {
      unit: "second",
      usd: 0.15,
      rates: [
        { audio: true, usd: 0.15 },
        { audio: false, usd: 0.1 },
      ],
    },
    capabilities: {
      resolutions: ["720p", "1080p"],
      ratios: ["16:9", "9:16"],
      durations: [4, 6, 8],
      supportsAudio: true,
      supportsStartImage: true,
      startImageEndpoint: "fal-ai/veo3.1/fast/image-to-video",
      supportsEndImage: true,
      endImageEndpoint: "fal-ai/veo3.1/fast/first-last-frame-to-video",
      startImageForcesRatio: true,
    },
    priceSource: "fal.ai/models/fal-ai/veo3.1/fast — $0.10/s without audio, $0.15/s with, 720p/1080p (checked 2026-12-01)",
    sortOrder: 50,
  },
  {
    // Claude writes an animated HTML page; the worker records it frame by frame (lib/animation).
    id: "html-animation",
    provider: "animation",
    endpoint: "claude+chromium",
    kind: "video",
    name: "Animation (Claude)",
    description: "Motion graphics, titles and explainers that Claude designs and animates, up to a minute. Optional voice-over the animation is timed to, and background music (ElevenLabs or Suno), each switched on separately. Free on your Claude plan apart from the sound; takes a few minutes.",
    tier: "budget",
    // Sound is charged at what the speech and music actually cost; these rates are only the estimate.
    pricing: { unit: "second", usd: 0, rates: [{ audio: true, usd: 0.0015 }], perStartedMinute: { music: true, usd: 0.6 } },
    capabilities: {
      resolutions: ["720p", "1080p"],
      ratios: ["16:9", "9:16", "1:1", "4:5"],
      durations: [5, 10, 15, 20, 30, 45, 60],
      supportsAudio: true,
      supportsVoiceScript: true,
      supportsStartImage: false,
    },
    priceSource: "Runs on your Claude plan and this server: no per-video charge. Voice-over: ElevenLabs speech per 1,000 characters. Music: ElevenLabs Music through fal, $0.60 per started minute, or Suno through sunoapi.org (about $0.06, charged by the credits used)",
    sortOrder: 51,
  },
  {
    // Claude writes a three.js page; the worker records it with WebGL in software (lib/three, lib/animation).
    id: "three-video",
    provider: "animation",
    endpoint: "claude+three",
    kind: "video",
    name: "3D video (Claude)",
    description: "3D scenes Claude builds with three.js: products, abstract shapes, logos and worlds with a moving camera, up to 30 seconds. Optional voice-over and music like Animation. Free on your Claude plan apart from the sound; rendered on this server without a graphics card, so it takes a few minutes.",
    tier: "budget",
    pricing: { unit: "second", usd: 0, rates: [{ audio: true, usd: 0.0015 }], perStartedMinute: { music: true, usd: 0.6 } },
    capabilities: {
      resolutions: ["720p", "1080p"],
      ratios: ["16:9", "9:16", "1:1", "4:5"],
      durations: [5, 10, 15, 20, 30],
      supportsAudio: true,
      supportsVoiceScript: true,
      supportsStartImage: false,
    },
    priceSource: "Runs on your Claude plan and this server: no per-video charge. Sound costs the same as Animation's (ElevenLabs speech, ElevenLabs or Suno music)",
    sortOrder: 52,
  },
  {
    // Studio's render: the worker joins the timeline's scenes with ffmpeg. Never offered as a model.
    id: "studio-render",
    provider: "studio",
    endpoint: "ffmpeg",
    kind: "video",
    name: "Studio",
    description: "A video edited in Studio from library clips, images, color screens and title cards.",
    tier: "budget",
    pricing: { unit: "second", usd: 0 },
    capabilities: { hidden: true },
    priceSource: "Rendered on this server with ffmpeg: no charge",
    sortOrder: 52,
  },
  {
    // Studio's bridge scenes: the two frames a generated in-between clip starts and ends on. Never offered as a model.
    id: "studio-frames",
    provider: "studio",
    endpoint: "ffmpeg",
    kind: "image",
    name: "Studio frames",
    description: "The last frame of one Studio scene and the first frame of the next.",
    tier: "budget",
    pricing: { unit: "image", usd: 0 },
    capabilities: { hidden: true },
    priceSource: "Drawn on this server with ffmpeg: no charge",
    sortOrder: 53,
  },
  {
    // Designs: the worker's browser draws a design's layers to a PNG. Never offered as a model.
    id: "design-render",
    provider: "studio",
    endpoint: "chromium",
    kind: "image",
    name: "Design",
    description: "A still image built from layers: images, text, shapes and lines.",
    tier: "budget",
    pricing: { unit: "image", usd: 0 },
    capabilities: { hidden: true },
    priceSource: "Drawn on this server: no charge",
    sortOrder: 56,
  },
  {
    id: "studio-music",
    provider: "studio",
    endpoint: "fal-ai/elevenlabs/music",
    kind: "tts",
    name: "Studio music",
    description: "Instrumental music for a Studio video's music lane, made to a brief.",
    tier: "budget",
    pricing: { unit: "second", usd: 0.01 },
    capabilities: { hidden: true },
    priceSource: "fal: ElevenLabs Music, $0.60 per minute of output, rounded up to whole minutes",
    sortOrder: 54,
  },
  {
    // Suno through sunoapi.org (a third-party gateway): songs with vocals or instrumentals for the music lane.
    id: "studio-suno",
    provider: "suno",
    endpoint: "V6",
    kind: "tts",
    name: "Suno",
    description: "Songs with vocals, or instrumentals, made by Suno V6 for a Studio video's music lane. Two takes per request.",
    tier: "premium",
    // An estimate per request: sunoapi.org doesn't publish credits per song. The real cost is read from the credit balance.
    pricing: { unit: "image", usd: 0.06 },
    capabilities: { hidden: true },
    priceSource: "sunoapi.org credits ($5 per 1,000). Credits per song aren't published: the $0.06 is an estimate, and each job is charged what your balance actually dropped",
    sortOrder: 55,
  },
];

// ---------- Video (BytePlus direct): Seedance. USD per million tokens, no input video. ----------
const SEEDANCE_RATIOS = ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9"];
const FACE_NOTE = "BytePlus rejects start images that show real human faces.";
const SEEDANCE: [id: string, endpoint: string, name: string, rates: Record<string, number>, minMax: [number, number], table: "seedance20" | "seedance25", tier: "budget" | "premium", desc: string, sort: number][] = [
  ["seedance-2-0-mini", "dreamina-seedance-2-0-mini-260615", "Seedance 2.0 Mini", { "480p": 3.5, "720p": 3.5 }, [4, 15], "seedance20", "budget", "Cheapest Seedance. 5 s at 720p ≈ $0.38.", 30],
  ["seedance-2-0-fast", "dreamina-seedance-2-0-fast-260128", "Seedance 2.0 Fast", { "480p": 5.6, "720p": 5.6 }, [4, 15], "seedance20", "premium", "5 s at 720p ≈ $0.60.", 31],
  ["seedance-2-0", "dreamina-seedance-2-0-260128", "Seedance 2.0", { "480p": 7.0, "720p": 7.0, "1080p": 7.7 }, [4, 15], "seedance20", "premium", "5 s at 720p ≈ $0.76; 1080p ≈ $1.87.", 32],
  ["seedance-2-5-flash", "dreamina-seedance-2-5-flash-261115", "Seedance 2.5 Flash", { "480p": 7.0, "720p": 7.0 }, [4, 30], "seedance25", "premium", "Newer, up to 30 s. 5 s at 720p ≈ $0.76.", 33],
  ["seedance-2-5", "dreamina-seedance-2-5-260628", "Seedance 2.5", { "480p": 10.7, "720p": 10.7, "1080p": 11.7 }, [4, 30], "seedance25", "premium", "Best Seedance. 5 s at 720p ≈ $1.16.", 34],
];
const SEEDANCE_MODELS: NewModel[] = SEEDANCE.map(([id, endpoint, name, rates, [min, max], table, tier, description, sortOrder]) => ({
  id,
  provider: "byteplus",
  endpoint,
  kind: "video",
  name,
  description,
  tier,
  pricing: {
    unit: "mtoken",
    usd: rates["720p"],
    rates: Object.entries(rates).map(([resolution, usd]) => ({ resolution, usd })),
  },
  capabilities: {
    resolutions: Object.keys(rates),
    ratios: SEEDANCE_RATIOS,
    minDuration: min,
    maxDuration: max,
    supportsAudio: true,
    sizeTable: table,
    supportsStartImage: true,
    startImageForcesRatio: true,
    // First and last frame: documented by BytePlus for Seedance 2.0, 2.0 Fast and 2.5. For Mini, by the hosts
    // that serve it (fal.ai, Cloudflare, Atlas Cloud; checked 2026-12-11). Not found for 2.5 Flash.
    ...(["seedance-2-0", "seedance-2-0-mini", "seedance-2-0-fast", "seedance-2-5"].includes(id) ? { supportsEndImage: true } : {}),
    startImageNote: FACE_NOTE,
    rejectsFaces: true,
  },
  priceSource: `docs.byteplus.com/docs/en/modelark/model-pricing — ${Object.entries(rates)
    .map(([r, u]) => `${r} $${u}/M`)
    .join(", ")}, no input video (checked 2026-12-01)`,
  sortOrder,
}));

// ---------- Mock (dev only, ENABLE_MOCK_PROVIDER=1) ----------
const MOCK_MODELS: NewModel[] = [
  {
    id: "mock-image",
    provider: "mock",
    endpoint: "mock/image",
    kind: "image",
    name: "Mock image (dev only)",
    description: "No API call. Only shown when ENABLE_MOCK_PROVIDER=1. Simulated $0.01 per image.",
    tier: "budget",
    pricing: { unit: "image", usd: 0.01 },
    capabilities: { imageSizes: ALL_SIZES, maxImages: 4 },
    priceSource: "simulated",
    sortOrder: 0,
  },
  {
    id: "mock-image-ref",
    provider: "mock",
    endpoint: "mock/image-ref",
    kind: "image",
    name: "Mock character image (dev only)",
    description: "No API call. Takes a character like Nano Banana does. Simulated $0.01 per image.",
    tier: "budget",
    pricing: { unit: "image", usd: 0.01 },
    capabilities: {
      aspectRatios: ["1:1", "4:3", "16:9", "21:9", "3:4", "9:16"],
      maxImages: 4,
      supportsReferences: true,
      maxReferences: 4,
    },
    priceSource: "simulated",
    sortOrder: 1,
  },
  {
    id: "mock-train",
    provider: "mock",
    endpoint: "mock/train",
    kind: "train",
    name: "Mock LoRA training (dev only)",
    description: "No API call: finishes in ~3 s with fake weights. Simulated $0.0005 per step.",
    tier: "budget",
    pricing: { unit: "step", usd: 0.0005 },
    capabilities: { trainingSteps: [500, 1000, 2000] },
    priceSource: "simulated",
    sortOrder: 0,
  },
  {
    id: "mock-lora-image",
    provider: "mock",
    endpoint: "mock/lora-image",
    kind: "image",
    name: "Mock LoRA image (dev only)",
    description: "No API call. Uses a character's (mock) trained LoRA. Simulated $0.01 per image.",
    tier: "budget",
    pricing: { unit: "image", usd: 0.01 },
    capabilities: { imageSizes: ALL_SIZES, maxImages: 4, supportsLora: true, requiresLora: true },
    priceSource: "simulated",
    sortOrder: 2,
  },
  {
    id: "mock-tts",
    provider: "mock",
    endpoint: "mock/tts",
    kind: "tts",
    name: "Mock voice (dev only)",
    description: "No API call: silence as long as the script. Simulated $0.01 per 1000 characters.",
    tier: "budget",
    pricing: { unit: "kchar", usd: 0.01 },
    capabilities: { voices: [{ id: "mock_a", label: "Mock A" }, { id: "mock_b", label: "Mock B" }], maxChars: 3000 },
    priceSource: "simulated",
    sortOrder: 0,
  },
  {
    id: "mock-talk",
    provider: "mock",
    endpoint: "mock/talk",
    kind: "lipsync",
    name: "Mock talking clip (dev only)",
    description: "No API call: returns the test pattern. Simulated $0.01 per second.",
    tier: "budget",
    pricing: { unit: "second", usd: 0.01 },
    capabilities: { maxSeconds: 60 },
    priceSource: "simulated",
    sortOrder: 0,
  },
  {
    id: "mock-video",
    provider: "mock",
    endpoint: "mock/video",
    kind: "video",
    name: "Mock video (dev only)",
    description: "No API call: returns a 3 s test pattern. Simulated $0.01 per second ($0.02 with sound).",
    tier: "budget",
    pricing: { unit: "second", usd: 0.01, rates: [{ audio: true, usd: 0.02 }] },
    capabilities: {
      resolutions: ["480p", "720p"],
      ratios: ["16:9", "9:16", "1:1"],
      durations: [3, 5],
      supportsAudio: true,
      supportsStartImage: true,
      supportsEndImage: true,
      startImageForcesRatio: true,
    },
    priceSource: "simulated",
    sortOrder: 0,
  },
];

/** Read image (canvas): Claude reads an image and writes text, through your Claude plan. */
const READ_MODELS: NewModel[] = [
  {
    id: "claude-read-image",
    provider: "claude",
    endpoint: "claude-code", // the model is CLAUDE_MODEL in src/lib/claude-cli.ts
    kind: "llm",
    name: "Claude (reads images)",
    description: "Reads an image and writes what you ask for: a description, a prompt, the text in it.",
    tier: "budget",
    // Runs through Claude Code on your Claude plan: no per-request charge (it counts toward the plan's limits).
    pricing: { unit: "image", usd: 0 },
    capabilities: {},
    priceSource: "Included in your Claude plan (Claude Code sign-in)",
    sortOrder: 0,
  },
];

const MODELS = [...IMAGE_MODELS, ...LORA_MODELS, ...READ_MODELS, ...TALK_MODELS, ...FAL_VIDEO_MODELS, ...SEEDANCE_MODELS, ...MOCK_MODELS];

async function main() {
  for (const m of MODELS) {
    await db()
      .insert(schema.models)
      .values(m)
      .onConflictDoUpdate({
        target: schema.models.id,
        set: {
          provider: sql`excluded.provider`,
          endpoint: sql`excluded.endpoint`,
          kind: sql`excluded.kind`,
          name: sql`excluded.name`,
          description: sql`excluded.description`,
          tier: sql`excluded.tier`,
          pricing: sql`excluded.pricing`,
          capabilities: sql`excluded.capabilities`,
          priceSource: sql`excluded.price_source`,
          sortOrder: sql`excluded.sort_order`,
        },
      });
  }
  console.info(`[seed] upserted ${MODELS.length} models`);

  // One-click apps: every apps/*.json recipe, validated before it's stored.
  const dir = path.join(process.cwd(), "apps");
  const files = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
  for (const f of files) {
    const recipe = parseRecipe(JSON.parse(await readFile(path.join(dir, f), "utf8")), `apps/${f}`);
    const row = { name: recipe.name, description: recipe.description, recipe, sortOrder: recipe.sortOrder };
    // `enabled` only on first insert: an app someone deleted (enabled=false) stays hidden after re-seeds.
    await db().insert(schema.apps).values({ slug: recipe.slug, ...row, enabled: true }).onConflictDoUpdate({ target: schema.apps.slug, set: row });
  }
  console.info(`[seed] upserted ${files.length} apps`);

  const owner = env().OWNER_EMAIL?.toLowerCase();
  if (owner) {
    const inserted = await db()
      .insert(schema.users)
      .values({
        email: owner,
      })
      .onConflictDoNothing()
      .returning();
    console.info(inserted.length ? `[seed] created account ${owner}` : `[seed] account ${owner} already exists`);
  } else {
    console.info("[seed] OWNER_EMAIL not set; no account created");
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
