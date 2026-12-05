// Shared by the canvas editor's components: what the server passes in, and each node type's
// default settings. Node data matches what the graph engine (src/lib/graph.ts) expects.
import type { NodeType } from "@/lib/graph-ports";
import type { ModelOption } from "../../create-image";

export type CanvasModels = { image: ModelOption[]; video: ModelOption[]; lipsync: ModelOption[]; tts: ModelOption[] };
export type CharacterOpt = { id: string; name: string; coverUrl: string | null };
export type NodeData = Record<string, unknown>;

export const NODE_LABELS: Record<NodeType, string> = {
  text: "Text",
  "image-asset": "Image (library)",
  character: "Character",
  lora: "LoRA",
  image: "Image model",
  video: "Video model",
  talk: "Talking clip",
  read: "Read image",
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
  }
}
