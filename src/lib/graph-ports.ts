// The canvas's port rules, shared by the server (graph.ts checks every board) and the editor
// (which only lets you draw connections that would pass). No server imports: safe in the browser.

export type PortType = "text" | "image" | "video" | "character" | "lora";
export type NodeType = "text" | "image-asset" | "character" | "lora" | "image" | "video" | "talk" | "read";

/** What each node type puts out. */
export const OUTPUT: Record<NodeType, PortType> = {
  text: "text",
  "image-asset": "image",
  character: "character",
  lora: "lora",
  image: "image",
  video: "video",
  talk: "video",
  read: "text",
};

/** What each node type takes in: port → type, how many connections it accepts, and a label. */
export const INPUTS: Record<NodeType, Record<string, { type: PortType; max: number; label: string }>> = {
  text: {},
  "image-asset": {},
  character: {},
  lora: {},
  image: {
    prompt: { type: "text", max: 8, label: "Prompt" },
    images: { type: "image", max: 4, label: "Images" },
    character: { type: "character", max: 1, label: "Character" },
    loras: { type: "lora", max: 4, label: "LoRAs" },
  },
  video: {
    prompt: { type: "text", max: 8, label: "Prompt" },
    start: { type: "image", max: 1, label: "Start frame" },
    character: { type: "character", max: 1, label: "Character" },
  },
  talk: {
    script: { type: "text", max: 8, label: "Script" },
    face: { type: "image", max: 1, label: "Face" },
  },
  read: {
    image: { type: "image", max: 1, label: "Image" },
    prompt: { type: "text", max: 8, label: "Prompt" },
  },
};

/** "image" → 0, "image.2" → 2: which of a node's outputs an edge carries. */
export function outputIndex(handle: string | null | undefined): number {
  const n = handle?.split(".")[1];
  return n === undefined ? 0 : Number(n);
}
