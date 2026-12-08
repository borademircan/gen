// The canvas's port rules, shared by the server (graph.ts checks every board) and the editor
// (which only lets you draw connections that would pass). No server imports: safe in the browser.

export type PortType = "text" | "image" | "video" | "audio" | "character" | "lora" | "setting";
export type NodeType = "text" | "image-asset" | "character" | "lora" | "field" | "image" | "video" | "talk" | "read" | "voice" | "music" | "audio-asset" | "video-asset" | "inpaint" | "join" | "avatar" | "write" | "stock" | "bridge" | "train";

/** What each node type puts out. */
export const OUTPUT: Record<NodeType, PortType> = {
  text: "text",
  "image-asset": "image",
  character: "character",
  lora: "lora",
  field: "setting",
  image: "image",
  video: "video",
  talk: "video",
  read: "text",
  voice: "audio",
  music: "audio",
  "audio-asset": "audio",
  "video-asset": "video",
  inpaint: "image",
  join: "video",
  avatar: "image",
  write: "text",
  /** A photo or a clip: see outputOf. */
  stock: "image",
  bridge: "video",
  train: "character",
};

/** What each node type takes in: port → type, how many connections it accepts, and a label. */
export const INPUTS: Record<NodeType, Record<string, { type: PortType; max: number; label: string }>> = {
  text: {},
  "image-asset": {},
  character: {},
  lora: {},
  field: {},
  image: {
    prompt: { type: "text", max: 8, label: "Prompt" },
    images: { type: "image", max: 4, label: "Images" },
    character: { type: "character", max: 1, label: "Character" },
    loras: { type: "lora", max: 4, label: "LoRAs" },
  },
  video: {
    prompt: { type: "text", max: 8, label: "Prompt" },
    start: { type: "image", max: 1, label: "Start frame" },
    /** Models with supportsEndImage only, and with a start frame. */
    end: { type: "image", max: 1, label: "End frame" },
    character: { type: "character", max: 1, label: "Character" },
    /** Animation only: your own voice-over and music instead of generated ones. */
    voiceTrack: { type: "audio", max: 1, label: "Voice track (Animation)" },
    musicTrack: { type: "audio", max: 1, label: "Music track (Animation)" },
  },
  talk: {
    script: { type: "text", max: 8, label: "Script" },
    face: { type: "image", max: 1, label: "Face" },
    /** A ready voice track: spoken instead of the script. */
    audio: { type: "audio", max: 1, label: "Voice track" },
  },
  read: {
    image: { type: "image", max: 1, label: "Image" },
    prompt: { type: "text", max: 8, label: "Prompt" },
  },
  voice: {
    script: { type: "text", max: 8, label: "Script" },
  },
  music: {
    brief: { type: "text", max: 8, label: "Description or style" },
    lyrics: { type: "text", max: 8, label: "Lyrics" },
  },
  "audio-asset": {},
  "video-asset": {},
  inpaint: {
    image: { type: "image", max: 1, label: "Image" },
    prompt: { type: "text", max: 8, label: "What to put in the painted area" },
  },
  join: {
    videos: { type: "video", max: 8, label: "Clips (top to bottom)" },
    audio: { type: "audio", max: 1, label: "Soundtrack" },
  },
  avatar: {},
  write: {
    text: { type: "text", max: 8, label: "Text to work from" },
  },
  stock: {},
  bridge: {
    from: { type: "image", max: 1, label: "From image" },
    to: { type: "image", max: 1, label: "To image" },
    prompt: { type: "text", max: 8, label: "Prompt" },
  },
  train: {
    photos: { type: "image", max: 20, label: "Photos of the person" },
  },
};

/** Input ports a node doesn't offer with its current settings (the Video node's end frame and Animation tracks). */
export function hiddenInputs(type: NodeType, caps: { supportsEndImage?: boolean; supportsVoiceScript?: boolean } | undefined): string[] {
  if (type !== "video") return [];
  return [...(caps?.supportsEndImage ? [] : ["end"]), ...(caps?.supportsVoiceScript ? [] : ["voiceTrack", "musicTrack"])];
}

/** "image" → 0, "image.2" → 2: which of a node's outputs an edge carries. */
export function outputIndex(handle: string | null | undefined): number {
  const n = handle?.split(".")[1];
  return n === undefined ? 0 : Number(n);
}

// ---------- Form fields ----------
// A Form field node is a choice the person makes when the board runs as an app. Its "setting"
// output connects to a node setting's handle ("set.<key>"), and its value replaces that setting.

export const SET_PREFIX = "set.";
export type SettingKind = "text" | "number" | "boolean";

/** The node settings a Form field can fill, with how their values are stored. */
export const SETTINGS: Partial<Record<NodeType, Record<string, { label: string; kind: SettingKind }>>> = {
  image: {
    modelId: { label: "Model", kind: "text" },
    aspectRatio: { label: "Ratio", kind: "text" },
    imageSize: { label: "Size", kind: "text" },
    numImages: { label: "Images", kind: "number" },
    loraScale: { label: "Likeness", kind: "number" },
  },
  video: {
    modelId: { label: "Model", kind: "text" },
    duration: { label: "Duration", kind: "number" },
    resolution: { label: "Resolution", kind: "text" },
    ratio: { label: "Ratio", kind: "text" },
    generateAudio: { label: "Sound", kind: "boolean" },
    voiceOver: { label: "Voice-over", kind: "boolean" },
    music: { label: "Music", kind: "boolean" },
  },
  talk: { voice: { label: "Voice", kind: "text" } },
  voice: { voice: { label: "Voice", kind: "text" } },
  music: {
    instrumental: { label: "Instrumental", kind: "boolean" },
    lengthS: { label: "Length", kind: "number" },
  },
  join: {
    ratio: { label: "Ratio", kind: "text" },
    resolution: { label: "Size", kind: "text" },
  },
  lora: { scale: { label: "Strength", kind: "number" } },
};

/**
 * How a Form field asks in the app. Choice types fill node settings they're connected to; text
 * types put out text instead (into prompts and scripts, like a Text node).
 */
export const FIELD_TYPES = {
  dropdown: { label: "Dropdown", text: false },
  buttons: { label: "Buttons", text: false },
  checkbox: { label: "Checkbox", text: false },
  slider: { label: "Slider", text: false },
  text: { label: "Text", text: true },
  textarea: { label: "Long text", text: true },
} as const;
export type FieldType = keyof typeof FIELD_TYPES;

/** A Form field's type; older boards have none, which means a dropdown. */
export function fieldTypeOf(data: Record<string, unknown> | undefined): FieldType {
  const t = data?.fieldType;
  return typeof t === "string" && t in FIELD_TYPES ? (t as FieldType) : "dropdown";
}

export function isTextField(data: Record<string, unknown> | undefined): boolean {
  return FIELD_TYPES[fieldTypeOf(data)].text;
}

/**
 * A choice field with its own values (typed options, or a slider range) instead of a setting's.
 * Like a text field, it puts its pick out as text, for prompts and scripts.
 */
export function hasCustomValues(data: Record<string, unknown> | undefined): boolean {
  return data?.custom === true && !isTextField(data) && fieldTypeOf(data) !== "checkbox";
}

/** Whether a Form field puts out text (text types and custom-value choices) rather than a setting. */
export function fieldPutsOutText(data: Record<string, unknown> | undefined): boolean {
  return isTextField(data) || hasCustomValues(data);
}

/** The text a Form field adds to a prompt or script: "Label: value" (just the value without a label; nothing when empty). */
export function fieldText(data: Record<string, unknown> | undefined): string {
  const value = String(data?.value ?? "").trim();
  const label = String(data?.label ?? "").trim();
  return value && label ? `${label}: ${value}` : value;
}

/** What a node puts out: as OUTPUT, except a Form field that puts out text and a Stock node holding a clip. */
export function outputOf(type: NodeType, data?: Record<string, unknown>): PortType {
  if (type === "stock") return data?.kind === "video" ? "video" : "image";
  return type === "field" && fieldPutsOutText(data) ? "text" : OUTPUT[type];
}

/**
 * The field types that suit what a Form field is connected to: a checkbox only for on/off settings,
 * a slider only for numbers. Text types always (switching to one disconnects the settings). With its
 * own values: dropdown, buttons or slider (no checkbox).
 */
export function fieldTypesFor(kinds: SettingKind[], custom = false): FieldType[] {
  return (Object.keys(FIELD_TYPES) as FieldType[]).filter(
    (t) =>
      FIELD_TYPES[t].text ||
      t === "dropdown" ||
      t === "buttons" ||
      (custom ? t === "slider" : false) ||
      (!custom && t === "checkbox" && kinds.length > 0 && kinds.every((k) => k === "boolean")) ||
      (!custom && t === "slider" && kinds.length > 0 && kinds.every((k) => k === "number")),
  );
}

/** A custom slider's values: min to max in steps (at most 100 notches). */
export function sliderValues(range: { min: number; max: number; step: number }): { value: string; label: string }[] {
  const { min, max, step } = range;
  if (!(step > 0) || !(max >= min)) return [];
  const count = Math.min(100, Math.floor((max - min) / step + 1e-9) + 1);
  return Array.from({ length: count }, (_, i) => {
    const v = String(Number((min + i * step).toFixed(6)));
    return { value: v, label: v };
  });
}

/** One option per line (blank lines and repeats dropped), as Form field options. */
export function linesToOptions(text: string): { value: string; label: string }[] {
  const seen = new Set<string>();
  return text
    .split("\n")
    .map((l) => l.trim().slice(0, 200))
    .filter((l) => l && !seen.has(l) && seen.add(l))
    .slice(0, 100)
    .map((l) => ({ value: l, label: l }));
}

/** "set.duration" → "duration"; null for an ordinary input port. */
export function settingOf(handle: string | null | undefined): string | null {
  return handle?.startsWith(SET_PREFIX) ? handle.slice(SET_PREFIX.length) : null;
}

type FieldNode = { id: string; type: string; data: Record<string, unknown> };
type FieldEdge = { source: string; target: string; targetHandle?: string | null };

/**
 * Writes each Form field's value into the settings it's connected to (an empty value leaves the
 * node's own setting). A field that picks the model also clears the node's preferred-model list.
 */
export function applyFields<N extends FieldNode>(nodes: N[], edges: FieldEdge[]): N[] {
  const byId = new Map<string, N>();
  for (const n of nodes) if (n && typeof n === "object" && typeof n.id === "string") byId.set(n.id, n);
  const patches = new Map<string, Record<string, unknown>>();
  for (const e of edges) {
    const key = settingOf(e?.targetHandle);
    const from = key ? byId.get(e.source) : undefined;
    const to = key ? byId.get(e.target) : undefined;
    if (!key || from?.type !== "field" || !to) continue;
    const def = SETTINGS[to.type as NodeType]?.[key];
    const raw = String(from.data?.value ?? "");
    if (!def || !raw) continue;
    const value = def.kind === "number" ? Number(raw) : def.kind === "boolean" ? raw === "true" : raw;
    patches.set(to.id, { ...patches.get(to.id), [key]: value, ...(key === "modelId" ? { models: undefined } : {}) });
  }
  if (!patches.size) return nodes;
  return nodes.map((n) => (n && patches.has(n.id) ? { ...n, data: { ...n.data, ...patches.get(n.id) } } : n));
}
