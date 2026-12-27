// Shared by the canvas editor's components: what the server passes in, and each node type's
// default settings. Node data matches what the graph engine (src/lib/graph.ts) expects.
import type { NodeType } from "@/lib/graph-ports";
import { IMAGE_ASPECT_LABELS, IMAGE_SIZE_LABELS, type ImageSize } from "@/lib/pricing";
import { EXTRA_LORA_SCALE_CHOICES, LORA_SCALE_CHOICES } from "@/lib/providers/types";
import type { ModelOption } from "../../create-image";

export type CanvasModels = {
  image: ModelOption[];
  video: ModelOption[];
  lipsync: ModelOption[];
  tts: ModelOption[];
  /** Whether a Suno key is set (the Music node needs one). */
  suno: boolean;
  /** Models that redraw a painted area (the Inpaint node). */
  inpaint: ModelOption[];
  /** LoRA trainers (the Train character node uses the first). */
  train: ModelOption[];
};

/** Song lengths the Music node offers in custom mode (seconds). */
export const MUSIC_LENGTHS = [30, 60, 90, 120, 180, 240, 300, 360];
export type CharacterOpt = { id: string; name: string; coverUrl: string | null };
/** An avatar for the Avatar node: its images (the first is the portrait) and its voice. */
export type AvatarOpt = { id: string; name: string; voiceLabel: string; images: { id: string; url: string }[] };
export type NodeData = Record<string, unknown>;

export const NODE_LABELS: Record<NodeType, string> = {
  text: "Text",
  "image-asset": "Image (library)",
  character: "Character",
  lora: "LoRA",
  field: "Form field",
  image: "Image model",
  video: "Video model",
  talk: "Talking clip",
  read: "Read image",
  voice: "Voice",
  music: "Music",
  "audio-asset": "Audio (library)",
  "video-asset": "Video (library)",
  inpaint: "Inpaint",
  join: "Join clips",
  avatar: "Avatar",
  write: "Write text",
  stock: "Stock (Pexels)",
  bridge: "Bridge",
  train: "Train character",
};

export function durationOptions(m: ModelOption): number[] {
  const c = m.capabilities;
  if (c.durations) return c.durations;
  const min = c.minDuration ?? 1;
  const max = c.maxDuration ?? 10;
  return Array.from({ length: max - min + 1 }, (_, i) => min + i);
}

/** Image settings valid for this model, keeping the current ones where it supports them. */
export function imageSettings(m: ModelOption | undefined, cur: NodeData = {}): NodeData {
  const c = m?.capabilities ?? {};
  if (c.aspectRatios) {
    const ar = typeof cur.aspectRatio === "string" && c.aspectRatios.includes(cur.aspectRatio) ? cur.aspectRatio : c.aspectRatios[0];
    return { aspectRatio: ar, imageSize: null };
  }
  const sizes = c.imageSizes ?? ["square_hd"];
  return { imageSize: typeof cur.imageSize === "string" && sizes.includes(cur.imageSize) ? cur.imageSize : sizes[0], aspectRatio: null };
}

/** Video settings valid for this model, keeping the current ones where it supports them. */
export function videoSettings(m: ModelOption | undefined, cur: NodeData = {}): NodeData {
  const c = m?.capabilities ?? {};
  const durations = m ? durationOptions(m) : [5];
  const d = typeof cur.duration === "number" ? cur.duration : 5;
  return {
    duration: durations.includes(d) ? d : durations.reduce((a, b) => (Math.abs(b - 5) < Math.abs(a - 5) ? b : a)),
    resolution: c.resolutions ? (typeof cur.resolution === "string" && c.resolutions.includes(cur.resolution) ? cur.resolution : c.resolutions[0]) : null,
    ratio: c.ratios ? (typeof cur.ratio === "string" && c.ratios.includes(cur.ratio) ? cur.ratio : c.ratios[0]) : null,
    generateAudio: Boolean(cur.generateAudio && c.supportsAudio),
  };
}

/** A sensible first model: the first budget one, else the first. */
function pick(list: ModelOption[]) {
  return list.find((m) => m.tier === "budget") ?? list[0];
}

export function defaultData(type: NodeType, models: CanvasModels): NodeData {
  switch (type) {
    case "text":
      return { text: "" };
    case "image-asset":
      return { assetId: "" };
    case "character":
      return { characterId: "" };
    case "lora":
      return { url: "", name: "", triggerWords: "", scale: 0.8 };
    case "field":
      return { label: "", fieldType: "dropdown", options: [], value: "", placeholder: "" };
    case "image": {
      const m = pick(models.image);
      return { modelId: m?.id ?? "", prompt: "", numImages: 1, ...imageSettings(m) };
    }
    case "video": {
      const m = pick(models.video);
      return { modelId: m?.id ?? "", prompt: "", ...videoSettings(m) };
    }
    case "talk": {
      const talk = pick(models.lipsync);
      const voice = pick(models.tts);
      return { talkModelId: talk?.id ?? "", script: "", voiceModelId: voice?.id ?? "", voice: voice?.capabilities.voices?.[0]?.id ?? "" };
    }
    case "read":
      return { prompt: "" };
    case "voice": {
      const voice = pick(models.tts);
      return { voiceModelId: voice?.id ?? "", voice: voice?.capabilities.voices?.[0]?.id ?? "", script: "", speed: 1 };
    }
    case "music":
      return { mode: "simple", brief: "", lyrics: "", title: "", instrumental: false, vocalGender: null, lengthS: 120 };
    case "audio-asset":
    case "video-asset":
      return { assetId: "" };
    case "inpaint":
      return { modelId: models.inpaint[0]?.id ?? "", prompt: "", maskAssetId: null, maskFor: null };
    case "join":
      return { ratio: "16:9", resolution: "720p", clipSound: true, audioVolume: 1 };
    case "avatar":
      return { avatarId: "", assetId: "" };
    case "write":
      return { prompt: "", spoken: false };
    case "stock":
      return { kind: "photo", assetId: "" };
    case "bridge": {
      const ends = models.video.filter((x) => x.capabilities.supportsEndImage);
      // The frames often show people, so a model that refuses real faces isn't the first pick.
      const m = ends.find((x) => x.tier === "budget" && !x.capabilities.rejectsFaces) ?? ends[0];
      const v = videoSettings(m);
      return { modelId: m?.id ?? "", prompt: "", duration: v.duration, resolution: v.resolution, ratio: "16:9", generateAudio: false };
    }
    case "train":
      return { name: "", consent: false, steps: 1000 };
  }
}

export type Choice = { value: string; label: string };

/** The values a node setting can take right now (for its current model), as Form field options. */
export function settingChoices(type: string | undefined, data: NodeData, key: string, models: CanvasModels): Choice[] {
  const opts = (vals: readonly (string | number)[], label: (v: string) => string = (v) => v) => vals.map((v) => ({ value: String(v), label: label(String(v)) }));
  if (type === "image") {
    const c = models.image.find((x) => x.id === data.modelId)?.capabilities ?? {};
    if (key === "modelId") return models.image.map((m) => ({ value: m.id, label: m.name }));
    if (key === "aspectRatio") return opts(c.aspectRatios ?? [], (v) => IMAGE_ASPECT_LABELS[v] ?? v);
    if (key === "imageSize") return opts(c.imageSizes ?? [], (v) => IMAGE_SIZE_LABELS[v as ImageSize] ?? v);
    if (key === "numImages") return opts(Array.from({ length: Math.min(c.maxImages ?? 4, 4) }, (_, i) => i + 1), (v) => `×${v}`);
    if (key === "loraScale") return opts(LORA_SCALE_CHOICES, (v) => `Like ${Number(v).toFixed(1)}`);
  }
  if (type === "video") {
    const m = models.video.find((x) => x.id === data.modelId);
    const c = m?.capabilities ?? {};
    if (key === "modelId") return models.video.map((x) => ({ value: x.id, label: x.name }));
    if (key === "duration") return opts(m ? durationOptions(m) : [], (v) => `${v} s`);
    if (key === "resolution") return opts(c.resolutions ?? []);
    if (key === "ratio") return opts(c.ratios ?? []);
    if (key === "generateAudio") return c.supportsAudio ? [{ value: "false", label: "No sound" }, { value: "true", label: "Sound" }] : [];
  }
  if (type === "join") {
    if (key === "ratio") return opts(["16:9", "9:16", "1:1", "4:5"]);
    if (key === "resolution") return opts(["720p", "1080p"]);
  }
  if (type === "music") {
    if (key === "instrumental") return [{ value: "false", label: "With vocals" }, { value: "true", label: "Instrumental" }];
    if (key === "lengthS") return opts(MUSIC_LENGTHS, (v) => `${Math.floor(Number(v) / 60)}:${String(Number(v) % 60).padStart(2, "0")}`);
  }
  if ((type === "talk" || type === "voice") && key === "voice") {
    const voices = models.tts.find((x) => x.id === data.voiceModelId)?.capabilities.voices ?? [];
    return voices.map((v) => ({ value: v.id, label: v.label }));
  }
  if (type === "lora" && key === "scale") return opts(EXTRA_LORA_SCALE_CHOICES, (v) => `Strength ${Number(v).toFixed(1)}`);
  return [];
}
