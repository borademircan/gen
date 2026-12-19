// Pure pricing helpers. Safe to import from client components.
import type { ModelCapabilities, ModelPricing } from "@/db/schema";

export const MICROS = 1_000_000;

// fal's image_size presets (pixel sizes as used by fal's FLUX endpoints).
export const IMAGE_SIZES = {
  square_hd: [1024, 1024],
  square: [512, 512],
  portrait_4_3: [768, 1024],
  portrait_16_9: [576, 1024],
  landscape_4_3: [1024, 768],
  landscape_16_9: [1024, 576],
  /** 2:1 equirectangular 360° panorama: not a fal preset, sent as { width, height } (lib/providers/fal). */
  panorama_2_1: [1536, 768],
} as const;

/** fal's own image_size presets; any other size goes to fal as { width, height }. */
export const FAL_SIZE_PRESETS: ImageSize[] = ["square_hd", "square", "portrait_4_3", "portrait_16_9", "landscape_4_3", "landscape_16_9"];

export type ImageSize = keyof typeof IMAGE_SIZES;

export const IMAGE_SIZE_LABELS: Record<ImageSize, string> = {
  square_hd: "Square HD (1024×1024)",
  square: "Square (512×512)",
  portrait_4_3: "Portrait 3:4 (768×1024)",
  portrait_16_9: "Portrait 9:16 (576×1024)",
  landscape_4_3: "Landscape 4:3 (1024×768)",
  landscape_16_9: "Landscape 16:9 (1024×576)",
  panorama_2_1: "360° panorama (1536×768)",
};

/** Cost of `count` images at the given size, in micro-dollars. */
export function imageCostMicros(pricing: ModelPricing, width: number, height: number, count = 1): number {
  let perImageUsd: number;
  if (pricing.unit === "megapixel") {
    const mp = (width * height) / 1_000_000;
    perImageUsd = (pricing.roundUp ? Math.ceil(mp) : mp) * pricing.usd;
  } else if (pricing.unit === "image") {
    perImageUsd = pricing.usd;
  } else {
    throw new Error(`imageCostMicros: unsupported pricing unit "${pricing.unit}"`);
  }
  return Math.round(perImageUsd * MICROS) * count;
}

export function estimateImageMicros(pricing: ModelPricing, size: ImageSize | null, count: number): number {
  // Models priced per image (and sized by aspect ratio) don't need pixel sizes.
  const [w, h] = size ? IMAGE_SIZES[size] : [1024, 1024];
  return imageCostMicros(pricing, w, h, count);
}

// Aspect ratios offered for image models that take aspect_ratio (e.g. Nano Banana).
export const IMAGE_ASPECT_LABELS: Record<string, string> = {
  "1:1": "Square 1:1",
  "4:3": "Landscape 4:3",
  "3:2": "Landscape 3:2",
  "16:9": "Landscape 16:9",
  "21:9": "Wide 21:9",
  "3:4": "Portrait 3:4",
  "2:3": "Portrait 2:3",
  "9:16": "Portrait 9:16",
  "4:5": "Portrait 4:5",
  "5:4": "Landscape 5:4",
};

// --- Video ---

type SizeTable = Record<string, Record<string, readonly [number, number]>>;

// Output pixel sizes, from BytePlus's create-task API reference (checked 2026-12-01).
const SEEDANCE_720_1080: SizeTable = {
  "720p": { "16:9": [1280, 720], "4:3": [1112, 834], "1:1": [960, 960], "3:4": [834, 1112], "9:16": [720, 1280], "21:9": [1470, 630] },
  "1080p": { "16:9": [1920, 1080], "4:3": [1664, 1248], "1:1": [1440, 1440], "3:4": [1248, 1664], "9:16": [1080, 1920], "21:9": [2206, 946] },
};
export const VIDEO_SIZE_TABLES: Record<"seedance20" | "seedance25", SizeTable> = {
  seedance20: {
    "480p": { "16:9": [864, 496], "4:3": [752, 560], "1:1": [640, 640], "3:4": [560, 752], "9:16": [496, 864], "21:9": [992, 432] },
    ...SEEDANCE_720_1080,
  },
  seedance25: {
    "480p": { "16:9": [854, 480], "4:3": [752, 560], "1:1": [640, 640], "3:4": [560, 752], "9:16": [480, 854], "21:9": [992, 432] },
    ...SEEDANCE_720_1080,
  },
};
export const VIDEO_FPS = 24;

/** Exact size, or with ratio "adaptive" (decided by the start image) the largest size at that resolution. */
export function videoDimensions(
  table: keyof typeof VIDEO_SIZE_TABLES,
  resolution: string,
  ratio: string,
): readonly [number, number] {
  const byRatio = VIDEO_SIZE_TABLES[table][resolution];
  if (!byRatio) throw new Error(`Unknown video resolution ${resolution}`);
  if (ratio === "adaptive") {
    return Object.values(byRatio).reduce((a, b) => (b[0] * b[1] > a[0] * a[1] ? b : a));
  }
  const dims = byRatio[ratio];
  if (!dims) throw new Error(`Unknown video size ${resolution} ${ratio}`);
  return dims;
}

/** BytePlus's formula: width × height × fps × seconds / 1024 (no input video). */
export function estimateVideoTokens(
  table: keyof typeof VIDEO_SIZE_TABLES,
  resolution: string,
  ratio: string,
  durationS: number,
): number {
  const [w, h] = videoDimensions(table, resolution, ratio);
  return Math.ceil((w * h * VIDEO_FPS * durationS) / 1024);
}

/** The rate that applies to this resolution and audio setting. */
export function rateFor(pricing: ModelPricing, opts: { resolution?: string | null; audio?: boolean }): number {
  const hit = pricing.rates?.find(
    (r) =>
      (r.resolution === undefined || r.resolution === opts.resolution) &&
      (r.audio === undefined || r.audio === opts.audio),
  );
  return hit ? hit.usd : pricing.usd;
}

export function tokenCostMicros(pricing: ModelPricing, tokens: number, opts: { resolution?: string | null } = {}): number {
  if (pricing.unit !== "mtoken") throw new Error(`tokenCostMicros: pricing unit is "${pricing.unit}"`);
  return Math.round(tokens * rateFor(pricing, opts)); // tokens × (usd / 1e6) × 1e6 micros
}

export type VideoEstimateInput = {
  resolution?: string | null;
  ratio?: string | null;
  duration: number;
  audio: boolean;
  /** Animation's background music, switched separately from the voice (follows audio when unset). */
  music?: boolean;
};

export function estimateVideoMicros(pricing: ModelPricing, caps: ModelCapabilities, v: VideoEstimateInput): number {
  if (pricing.unit === "mtoken") {
    if (!caps.sizeTable || !v.resolution) throw new Error("Token-priced video needs a size table and a resolution");
    const tokens = estimateVideoTokens(caps.sizeTable, v.resolution, v.ratio ?? "adaptive", v.duration);
    return tokenCostMicros(pricing, tokens, { resolution: v.resolution });
  }
  if (pricing.unit === "second") {
    const pm = pricing.perStartedMinute;
    const perMinute = pm && (pm.audio === undefined || pm.audio === v.audio) && (pm.music === undefined || pm.music === (v.music ?? v.audio))
      ? Math.ceil(v.duration / 60) * pm.usd
      : 0;
    return Math.round((rateFor(pricing, { resolution: v.resolution, audio: v.audio }) * v.duration + perMinute) * MICROS);
  }
  throw new Error(`estimateVideoMicros: unsupported pricing unit "${pricing.unit}"`);
}

/** Suno (sunoapi.org) per request, an estimate until the real cost is read from the credit balance. */
export const SUNO_EST_MICROS = 60_000;

export function formatUsd(micros: number): string {
  const usd = micros / MICROS;
  return `$${usd.toFixed(usd > 0 && usd < 0.1 ? 3 : 2)}`;
}
