import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { Model, User } from "@/db/schema";
import { getCharacter } from "@/lib/characters";
import { estimateTalkMicros, InputError, listGenerations, listModels } from "@/lib/generations";
import { runGraph, validateGraph } from "@/lib/graph";
import { applyFields, fieldPutsOutText, fieldTypeOf, hasCustomValues, isTextField, settingOf, type NodeType } from "@/lib/graph-ports";
import { estimateImageMicros, estimateVideoMicros, type ImageSize } from "@/lib/pricing";

// One-click apps (Phase 6, milestone 3): an app is a board graph plus the inputs a person fills in.
// - An image input fills the Image (library) node bound to it (data.input = the input's id).
// - A character input fills the Character node bound to it (picked from the studio's characters).
// - A text or choice input fills {{id}} placeholders in node prompts, scripts and texts, and any
//   Text node bound to it.
// - A generating node may list preferred models (data.models); the first one set up is used.
// Built-in apps live in apps/*.json (seeded); boards can be saved as apps too (canvases.ts).

const id = z.string().regex(/^[a-z][a-z0-9_]{0,30}$/, "ids are lowercase letters, digits and _");

const inputDef = z.discriminatedUnion("type", [
  z.object({ id, type: z.literal("image"), label: z.string(), help: z.string().optional(), optional: z.boolean().default(false) }),
  z.object({
    id,
    type: z.literal("choice"),
    label: z.string(),
    options: z.array(z.object({ value: z.string().min(1), label: z.string() })).min(1),
    /** How the app shows it (a Form field's type). Apps from before field types show buttons. */
    display: z.enum(["dropdown", "buttons", "checkbox", "slider"]).default("buttons"),
  }),
  z.object({
    id,
    type: z.literal("text"),
    label: z.string(),
    placeholder: z.string().optional(),
    maxLength: z.number().int().min(1).max(2000).default(200),
    optional: z.boolean().default(false),
    /** A text area instead of a one-line box. */
    multiline: z.boolean().default(false),
    /** What the box starts with (a text Form field's starting text). */
    default: z.string().max(2000).optional(),
  }),
  /** One of the studio's characters, picked when the app runs. */
  z.object({ id, type: z.literal("character"), label: z.string(), help: z.string().optional() }),
]);

const NODE_TYPES = ["text", "image-asset", "character", "lora", "field", "image", "video", "talk", "read", "voice", "music", "audio-asset", "video-asset", "inpaint", "join", "avatar", "write", "stock", "bridge", "train"] as const;
const graphNode = z.object({
  id: z.string().min(1).max(64),
  type: z.enum(NODE_TYPES),
  position: z.object({ x: z.number(), y: z.number() }).default({ x: 0, y: 0 }),
  data: z.record(z.string(), z.unknown()),
});
const graphEdge = z.object({ source: z.string(), sourceHandle: z.string().nullish(), target: z.string(), targetHandle: z.string() });

const recipeDef = z.object({
  slug: z.string().regex(/^[a-z0-9-]{2,40}$/),
  name: z.string().min(1).max(40),
  description: z.string().min(1).max(200),
  sortOrder: z.number().int().default(0),
  inputs: z.array(inputDef).max(8),
  graph: z.object({ nodes: z.array(graphNode).min(1).max(50), edges: z.array(graphEdge).max(200) }),
  /** Set when the app was saved from a board; saving that board again updates this app. */
  fromCanvasId: z.string().uuid().optional(),
});

export type Recipe = z.infer<typeof recipeDef>;
export type RecipeInput = Recipe["inputs"][number];
export type RecipeNode = z.infer<typeof graphNode>;
const PLACEHOLDER = /\{\{(\w+)\}\}/g;
const TEXT_FIELDS = ["prompt", "script", "text"] as const;
const DUMMY_ASSET = "00000000-0000-4000-8000-000000000000";

/** Validates a recipe: its shape, every input binding and placeholder, and the graph's wiring. */
export function parseRecipe(raw: unknown, source = "recipe"): Recipe {
  const parsed = recipeDef.safeParse(raw);
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    throw new Error(`${source}: ${i.path.join(".")}: ${i.message}`);
  }
  const r = parsed.data;
  const inputs = new Map(r.inputs.map((x) => [x.id, x]));
  if (inputs.size !== r.inputs.length) throw new Error(`${source}: duplicate input ids`);
  const bound = new Set<string>();
  for (const n of r.graph.nodes) {
    const input = typeof n.data.input === "string" ? inputs.get(n.data.input) : undefined;
    if (n.data.input !== undefined) {
      if (!input) throw new Error(`${source}: node "${n.id}" is bound to input "${n.data.input}", which doesn't exist`);
      const fits =
        n.type === "image-asset" ? input.type === "image"
        : n.type === "text" ? input.type === "text" || input.type === "choice"
        : n.type === "field" ? input.type === (isTextField(n.data) ? "text" : "choice")
        : n.type === "character" ? input.type === "character"
        : false;
      if (!fits) throw new Error(`${source}: node "${n.id}" (${n.type}) can't take the ${input.type} input "${input.id}"`);
      bound.add(input.id);
    }
    for (const f of TEXT_FIELDS) {
      if (typeof n.data[f] !== "string") continue;
      for (const m of (n.data[f] as string).matchAll(PLACEHOLDER)) {
        const ref = inputs.get(m[1]);
        if (!ref || (ref.type !== "text" && ref.type !== "choice")) throw new Error(`${source}: node "${n.id}" uses {{${m[1]}}}, which isn't a text or choice input`);
        bound.add(ref.id);
      }
    }
  }
  for (const i of r.inputs) if (!bound.has(i.id)) throw new Error(`${source}: input "${i.id}" isn't used anywhere`);
  // The wiring must be valid once inputs are filled in (models are checked when it runs).
  validateGraph({ nodes: r.graph.nodes.map((n) => ({ ...n, data: fillForCheck(n) })), edges: r.graph.edges });
  return r;
}

function fillForCheck(n: RecipeNode): Record<string, unknown> {
  if (n.type === "image-asset") return { ...n.data, assetId: n.data.assetId || DUMMY_ASSET };
  if (n.type === "character") return { ...n.data, characterId: n.data.characterId || DUMMY_ASSET };
  return n.data;
}

// ---------- Reading apps ----------

export async function listApps(): Promise<Recipe[]> {
  const rows = await db().select().from(schema.apps).where(eq(schema.apps.enabled, true)).orderBy(asc(schema.apps.sortOrder), asc(schema.apps.name));
  return rows.map((r) => parseRecipe(r.recipe, r.slug));
}

export async function getApp(slug: string): Promise<Recipe | null> {
  const [row] = await db().select().from(schema.apps).where(eq(schema.apps.slug, slug));
  return row?.enabled ? parseRecipe(row.recipe, row.slug) : null;
}

/**
 * Deletes an app. Apps saved from a board are removed (the board stays); built-in apps (apps/*.json)
 * are hidden instead, so the seed that runs on each deploy doesn't bring them back. Past runs stay in the Library.
 */
export async function deleteApp(slug: string): Promise<void> {
  const [row] = await db().select().from(schema.apps).where(eq(schema.apps.slug, slug));
  if (!row || !row.enabled) throw new InputError("No such app");
  if ((row.recipe as { fromCanvasId?: string }).fromCanvasId) await db().delete(schema.apps).where(eq(schema.apps.slug, slug));
  else await db().update(schema.apps).set({ enabled: false }).where(eq(schema.apps.slug, slug));
}

// ---------- Models and settings for a run ----------

type ModelPools = Record<"image" | "video" | "lipsync" | "tts", Model[]>;
async function modelPools(): Promise<ModelPools> {
  const [image, video, lipsync, tts] = await Promise.all([listModels("image"), listModels("video"), listModels("lipsync"), listModels("tts")]);
  return { image, video, lipsync, tts };
}

function closest(allowed: number[], want: number) {
  return allowed.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a));
}

/**
 * Picks the model a generating node will use (its preferred list, else its own model) and
 * adjusts its settings to what that model supports. Returns null when no model is set up.
 */
function resolveNode(n: RecipeNode, pools: ModelPools, hasImageInputs: boolean): { data: Record<string, unknown>; model: Model } | null {
  const d = n.data;
  const kind = n.type === "image" ? "image" : n.type === "video" ? "video" : "lipsync";
  const wanted = Array.isArray(d.models) ? (d.models as string[]) : [String(n.type === "talk" ? d.talkModelId : d.modelId)];
  const model = wanted
    .map((mid) => pools[kind].find((m) => m.id === mid))
    .find((m): m is Model => Boolean(m && (n.type !== "image" || !hasImageInputs || m.capabilities.supportsReferences)));
  if (!model) return null;
  const c = model.capabilities;
  if (n.type === "image") {
    const shape = c.aspectRatios
      ? { aspectRatio: typeof d.aspectRatio === "string" && (d.aspectRatio === "auto" || c.aspectRatios.includes(d.aspectRatio)) ? d.aspectRatio : hasImageInputs ? "auto" : c.aspectRatios.includes("1:1") ? "1:1" : c.aspectRatios[0], imageSize: null }
      : { imageSize: typeof d.imageSize === "string" && (c.imageSizes ?? []).includes(d.imageSize) ? d.imageSize : (c.imageSizes ?? ["landscape_4_3"]).includes("landscape_4_3") ? "landscape_4_3" : c.imageSizes?.[0], aspectRatio: null };
    return { model, data: { ...d, modelId: model.id, ...shape } };
  }
  if (n.type === "video") {
    const durations = c.durations ?? Array.from({ length: (c.maxDuration ?? 10) - (c.minDuration ?? 1) + 1 }, (_, i) => (c.minDuration ?? 1) + i);
    const want = Number(d.duration ?? 5);
    return {
      model,
      data: {
        ...d,
        modelId: model.id,
        duration: durations.includes(want) ? want : closest(durations, want),
        resolution: c.resolutions ? (typeof d.resolution === "string" && c.resolutions.includes(d.resolution) ? d.resolution : c.resolutions[0]) : null,
        ratio: c.ratios ? (typeof d.ratio === "string" && c.ratios.includes(d.ratio) ? d.ratio : c.ratios[0]) : null,
        generateAudio: Boolean(d.generateAudio && c.supportsAudio),
      },
    };
  }
  return { model, data: { ...d, talkModelId: model.id } };
}

const generating = (t: NodeType) => t === "image" || t === "video" || t === "talk";

// ---------- Planning: which model each node uses, and what it will cost ----------

export type PlannedStep = { id: string; type: "image" | "video" | "talk"; model: Model | null; estMicros: number };

export async function planApp(recipe: Recipe): Promise<PlannedStep[]> {
  const pools = await modelPools();
  // Form fields count with the choice the app starts with.
  return applyFields(recipe.graph.nodes, recipe.graph.edges)
    .filter((n) => generating(n.type))
    .map((n) => {
      const type = n.type as PlannedStep["type"];
      const hasImages = recipe.graph.edges.some((e) => e.target === n.id && e.targetHandle === "images");
      const r = resolveNode(n, pools, hasImages);
      if (!r) return { id: n.id, type, model: null, estMicros: 0 };
      const d = r.data;
      if (type === "image") {
        return { id: n.id, type, model: r.model, estMicros: estimateImageMicros(r.model.pricing, (d.imageSize as ImageSize) ?? null, Number(d.numImages ?? 1)) };
      }
      if (type === "video") {
        // A video fed a start frame takes the frame's shape on some models (no chosen ratio).
        const fromImage = recipe.graph.edges.some((e) => e.target === n.id && e.targetHandle === "start");
        const ratio = fromImage && r.model.capabilities.startImageForcesRatio ? null : ((d.ratio as string | null) ?? null);
        return {
          id: n.id,
          type,
          model: r.model,
          estMicros: estimateVideoMicros(r.model.pricing, r.model.capabilities, { resolution: (d.resolution as string | null) ?? null, ratio, duration: Number(d.duration), audio: Boolean(d.generateAudio) }),
        };
      }
      const voice = pools.tts.find((m) => m.id === d.voiceModelId) ?? null;
      return { id: n.id, type, model: r.model, estMicros: voice ? estimateTalkMicros(r.model, voice, String(d.script ?? "")) : 0 };
    });
}

// ---------- Running ----------

/** Fills {{id}} placeholders with the person's values, tidying the spaces an empty value leaves. */
function fill(template: string, recipe: Recipe, values: Record<string, string>) {
  return template
    .replace(PLACEHOLDER, (_, k: string) => {
      const def = recipe.inputs.find((i) => i.id === k);
      const v = values[k] ?? "";
      if (def?.type === "choice") return def.options.find((o) => o.value === v)?.value ?? "";
      return v;
    })
    // Tidy the gaps an empty value leaves, but keep line breaks (a script's pauses).
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/ +([.,])/g, "$1")
    .trim();
}

/** The board an app run executes: inputs filled in, models chosen, unused optional images dropped. */
async function appGraph(recipe: Recipe, values: Record<string, string>) {
  const pools = await modelPools();
  const dropped = new Set<string>();
  const filled: RecipeNode[] = [];
  for (const n of recipe.graph.nodes) {
    const data: Record<string, unknown> = { ...n.data };
    const bound = typeof data.input === "string" ? data.input : null;
    if (bound && n.type === "image-asset") {
      if (!values[bound]) {
        dropped.add(n.id); // an optional image left empty
        continue;
      }
      data.assetId = values[bound];
    }
    if (bound && n.type === "text") data.text = values[bound] ?? "";
    if (bound && n.type === "character") data.characterId = values[bound] ?? "";
    if (bound && n.type === "field") data.value = values[bound] ?? "";
    for (const f of TEXT_FIELDS) if (typeof data[f] === "string") data[f] = fill(data[f] as string, recipe, values);
    filled.push({ ...n, data });
  }
  // Form fields' choices go into the settings they fill before each node's model is picked;
  // the fields themselves (and their connections) aren't part of the run.
  const nodes: { id: string; type: string; data: Record<string, unknown> }[] = [];
  for (const n of applyFields(filled, recipe.graph.edges)) {
    if (n.type === "field") {
      // A text field's answer feeds prompts and scripts; a choice is already in its settings.
      if (fieldPutsOutText(n.data)) {
        // Runs as a field with the label the app shows: prompts get "Label: value", scripts the value.
        const label = recipe.inputs.find((i) => i.id === n.data.input)?.label ?? n.data.label;
        nodes.push({ id: n.id, type: "field", data: { ...n.data, label } });
      }
      continue;
    }
    let data = n.data;
    if (generating(n.type)) {
      const hasImages = recipe.graph.edges.some((e) => e.target === n.id && e.targetHandle === "images" && !dropped.has(e.source));
      const r = resolveNode(n, pools, hasImages);
      if (!r) throw new InputError(`This app needs a model that isn't set up (node "${n.id}"). Check the Keys page.`);
      data = r.data;
    }
    nodes.push({ id: n.id, type: n.type, data });
  }
  const edges = recipe.graph.edges.filter((e) => !dropped.has(e.source) && !dropped.has(e.target) && !settingOf(e.targetHandle));
  return { nodes, edges };
}

export async function runApp(user: User, slug: string, rawValues: unknown) {
  const recipe = await getApp(slug);
  if (!recipe) throw new InputError("App not found");
  const values = z.record(z.string(), z.string()).safeParse(rawValues ?? {});
  if (!values.success) throw new InputError("Invalid inputs");
  const v = values.data;

  for (const input of recipe.inputs) {
    const val = v[input.id]?.trim() ?? "";
    if (input.type === "choice") {
      if (!input.options.some((o) => o.value === val)) throw new InputError(`Pick an option for "${input.label}"`);
    } else if (input.type === "text") {
      if (!val && !input.optional) throw new InputError(`Fill in "${input.label}"`);
      if (val.length > input.maxLength) throw new InputError(`"${input.label}" is too long`);
    } else if (input.type === "character") {
      if (!(await getCharacter(user, val))) throw new InputError(`Pick a character for "${input.label}"`);
    } else if (!val && !input.optional) {
      throw new InputError(`Add an image for "${input.label}"`);
    }
  }

  const graph = await appGraph(recipe, v);
  const appRunId = randomUUID();
  // An app run always makes new results: running it again means a new take, not the old one.
  const { nodes } = await runGraph(user, graph, { reuse: false, meta: { appSlug: recipe.slug, appName: recipe.name, appRunId } });
  const ids = nodes.map((n) => n.generationId).filter((x): x is string => Boolean(x));
  const views = await listGenerations({ ids, limit: ids.length || 1 });
  const order = new Map(ids.map((x, i) => [x, i]));
  return { runId: appRunId, generations: views.sort((a, b) => order.get(a.id)! - order.get(b.id)!) };
}

// ---------- Boards ↔ apps (templates and "save as app") ----------

type BoardNode = { id: string; type: string; position: { x: number; y: number }; data: Record<string, unknown> };
type BoardEdge = { id: string; source: string; sourceHandle: string | null; target: string; targetHandle: string };
export type Board = { nodes: BoardNode[]; edges: BoardEdge[] };

const edgeId = (e: { source: string; sourceHandle?: string | null; target: string; targetHandle: string }) =>
  `e-${e.source}-${e.sourceHandle ?? "out"}-${e.target}-${e.targetHandle}`;

/**
 * An app as an editable board: inputs become "Ask when run" nodes, placeholders get their
 * default values (the first choice, or empty text), and each node uses a model that's set up.
 */
export async function boardFromRecipe(recipe: Pick<Recipe, "inputs" | "graph">): Promise<Board> {
  const pools = await modelPools();
  const defaults = Object.fromEntries(recipe.inputs.map((i) => [i.id, i.type === "choice" ? i.options[0].value : i.type === "text" ? (i.default ?? "") : ""]));
  const asRecipe = { ...recipe, slug: "board", name: "board", description: "board", sortOrder: 0 } as Recipe;
  const nodes = recipe.graph.nodes.map((n): BoardNode => {
    let data: Record<string, unknown> = { ...n.data };
    const input = typeof data.input === "string" ? recipe.inputs.find((i) => i.id === data.input) : undefined;
    delete data.input;
    if (input && n.type === "image-asset") data = { ...data, assetId: "", ask: true, label: input.label };
    if (input && n.type === "text") data = { ...data, text: defaults[input.id] ?? "", ask: true, label: input.label };
    if (input && n.type === "field") {
      // Keep the field's type (older apps have none: a choice shows as its display, text as a box).
      const type = input.type === "text" ? (input.multiline ? "textarea" : "text") : input.type === "choice" ? input.display : "dropdown";
      data = { ...data, label: input.label, fieldType: data.fieldType ?? type, ...(input.type === "text" ? { placeholder: input.placeholder ?? "", value: input.default ?? "" } : {}) };
    }
    if (input && n.type === "character") data = { ...data, characterId: "", ask: true, label: input.label };
    for (const f of TEXT_FIELDS) if (typeof data[f] === "string") data[f] = fill(data[f] as string, asRecipe, defaults);
    if (generating(n.type)) {
      const hasImages = recipe.graph.edges.some((e) => e.target === n.id && e.targetHandle === "images");
      const r = resolveNode({ ...n, data }, pools, hasImages);
      if (r) data = r.data;
      if (n.type === "talk" && Array.isArray(data.voiceModels)) {
        const voice = (data.voiceModels as string[]).map((mid) => pools.tts.find((m) => m.id === mid)).find(Boolean);
        if (voice) data = { ...data, voiceModelId: voice.id, voice: voice.capabilities.voices?.[0]?.id ?? "" };
      }
    }
    return { id: n.id, type: n.type, position: n.position, data };
  });
  const edges = recipe.graph.edges.map((e) => ({ id: edgeId(e), source: e.source, sourceHandle: e.sourceHandle ?? null, target: e.target, targetHandle: e.targetHandle }));
  return { nodes, edges };
}

/** Ready-made boards that aren't apps. */
const PRESETS: Record<string, { name: string; description: string; graph: Recipe["graph"] }> = {
  "character-video": {
    name: "Character video",
    description: "Pick a character and animate them.",
    graph: {
      nodes: [
        { id: "character", type: "character", position: { x: 0, y: 0 }, data: { characterId: "" } },
        {
          id: "video",
          type: "video",
          position: { x: 380, y: 0 },
          data: { modelId: "kling-3-standard", models: ["kling-3-standard", "veo-3-1-lite", "wan-2-6", "mock-video"], prompt: "They wave at the camera and smile", duration: 5, resolution: "720p", ratio: "16:9", generateAudio: false },
        },
      ],
      edges: [{ source: "character", sourceHandle: "character", target: "video", targetHandle: "character" }],
    },
  },
  "talking-photo": {
    name: "Talking clip from a photo",
    description: "A face photo says your script.",
    graph: {
      nodes: [
        { id: "face", type: "image-asset", position: { x: 0, y: 0 }, data: { assetId: "", ask: true, label: "Face photo" } },
        {
          id: "talk",
          type: "talk",
          position: { x: 380, y: 0 },
          data: {
            talkModelId: "heygen-avatar-6-turbo",
            models: ["heygen-avatar-6-turbo", "kling-ai-avatar", "mock-talk"],
            voiceModels: ["kokoro-us", "elevenlabs-turbo", "mock-tts"],
            voiceModelId: "kokoro-us",
            voice: "",
            script: "Hi! This is a quick test of a talking clip.",
          },
        },
      ],
      edges: [{ source: "face", sourceHandle: "image", target: "talk", targetHandle: "face" }],
    },
  },
};

export type Template = { id: string; name: string; description: string };
export async function listTemplates(): Promise<Template[]> {
  const apps = await listApps();
  return [
    ...Object.entries(PRESETS).map(([key, p]) => ({ id: `preset:${key}`, name: p.name, description: p.description })),
    ...apps.map((a) => ({ id: `app:${a.slug}`, name: a.name, description: a.description })),
  ];
}

/** A template ("preset:<key>" or "app:<slug>") as a board, with its name. */
export async function templateBoard(template: string): Promise<{ name: string; board: Board } | null> {
  const [kind, key] = template.split(":");
  if (kind === "preset" && PRESETS[key]) return { name: PRESETS[key].name, board: await boardFromRecipe({ inputs: [], graph: PRESETS[key].graph }) };
  if (kind === "app") {
    const app = await getApp(key ?? "");
    if (app) return { name: app.name, board: await boardFromRecipe(app) };
  }
  return null;
}

function slugify(name: string) {
  return (
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 36) || "app"
  );
}

/**
 * Saves a board as a one-click app. Its "Ask when run" nodes become the app's fields; everything
 * else is fixed. Saving the same board again updates its app (same slug). Returns the slug.
 */
export async function saveBoardAsApp(canvasId: string, board: { nodes: BoardNode[]; edges: BoardEdge[] }, meta: { name: string; description: string }): Promise<string> {
  const name = meta.name.trim().slice(0, 40);
  const description = meta.description.trim().slice(0, 200) || `Made from the board “${name}”.`;
  if (!name) throw new InputError("Give the app a name");

  const inputs: Recipe["inputs"] = [];
  const nodes = board.nodes.map((n): RecipeNode => {
    const data: Record<string, unknown> = { ...n.data };
    const ask = Boolean(data.ask);
    const label = String(data.label ?? "").trim().slice(0, 60);
    delete data.ask;
    delete data.label;
    if (ask && n.type === "character") {
      const inputId = `in_${inputs.length + 1}`;
      inputs.push({ id: inputId, type: "character", label: label || "Character" });
      data.input = inputId;
      data.characterId = "";
    } else if (ask && (n.type === "image-asset" || n.type === "text")) {
      const inputId = `in_${inputs.length + 1}`;
      if (n.type === "image-asset") inputs.push({ id: inputId, type: "image", label: label || "Image", optional: false });
      else inputs.push({ id: inputId, type: "text", label: label || "Text", placeholder: String(data.text ?? "").slice(0, 100) || undefined, maxLength: 500, optional: false, multiline: false });
      data.input = inputId;
      if (n.type === "image-asset") data.assetId = "";
    } else if (n.type === "field" && isTextField(data)) {
      // A text Form field becomes a text box (or area) in the app; its edges carry text into prompts.
      const name = label || "Text";
      if (!board.edges.some((e) => e.source === n.id)) throw new InputError(`The form field “${name}” isn't connected to a prompt or script.`);
      const multiline = fieldTypeOf(data) === "textarea";
      const inputId = `in_${inputs.length + 1}`;
      const placeholder = String(data.placeholder ?? "").trim() || undefined;
      const maxLength = multiline ? 2000 : 500;
      // Its starting text prefills the box in the app.
      const start = String(data.value ?? "").slice(0, maxLength) || undefined;
      inputs.push({ id: inputId, type: "text", label: name, placeholder, maxLength, optional: false, multiline, default: start });
      data.input = inputId;
    } else if (n.type === "field") {
      // A Form field becomes a choice in the app, starting with the board's own pick.
      const name = label || "Choice";
      const custom = hasCustomValues(data);
      if (!board.edges.some((e) => e.source === n.id)) {
        throw new InputError(`The form field “${name}” isn't connected to ${custom ? "a prompt or script" : "a setting"}.`);
      }
      const options = (Array.isArray(data.options) ? (data.options as { value: unknown; label: unknown }[]) : [])
        .map((o) => ({ value: String(o?.value ?? ""), label: String(o?.label ?? o?.value ?? "") }))
        .filter((o) => o.value);
      if (!options.length) throw new InputError(custom ? `Add at least one value to the form field “${name}”.` : `Tick at least one option in the form field “${name}”.`);
      const first = options.findIndex((o) => o.value === data.value);
      if (first > 0) options.unshift(...options.splice(first, 1));
      const inputId = `in_${inputs.length + 1}`;
      const shown = fieldTypeOf(data);
      inputs.push({ id: inputId, type: "choice", label: name, options, display: shown === "text" || shown === "textarea" ? "dropdown" : shown });
      data.input = inputId;
      data.options = options;
      data.value = options[0].value;
    } else if (n.type === "image-asset" && !data.assetId) {
      throw new InputError("An Image node has no picture. Pick one, or tick “Ask when run”.");
    } else if (n.type === "character" && !data.characterId) {
      throw new InputError("A Character node has no character picked.");
    }
    return { id: n.id, type: n.type as RecipeNode["type"], position: n.position, data };
  });
  if (!nodes.some((n) => generating(n.type))) throw new InputError("The board has nothing to make yet: add an image, video or talking-clip node.");

  // The same board keeps its app (and slug); otherwise pick a free slug from the name.
  const rows = await db().select({ slug: schema.apps.slug, recipe: schema.apps.recipe }).from(schema.apps);
  const existing = rows.find((r) => (r.recipe as { fromCanvasId?: string }).fromCanvasId === canvasId);
  let slug = existing?.slug;
  if (!slug) {
    const base = slugify(name);
    const taken = new Set(rows.map((r) => r.slug));
    slug = base;
    for (let i = 2; taken.has(slug) || slug.length < 2; i++) slug = `${base}-${i}`;
  }

  let recipe: Recipe;
  try {
    recipe = parseRecipe({ slug, name, description, sortOrder: 1000, inputs, graph: { nodes, edges: board.edges }, fromCanvasId: canvasId }, name);
  } catch (e) {
    throw new InputError(`This board can't be an app yet: ${(e as Error).message.replace(/^[^:]+: /, "")}`);
  }
  const row = { name: recipe.name, description: recipe.description, recipe, enabled: true, sortOrder: recipe.sortOrder };
  await db().insert(schema.apps).values({ slug, ...row }).onConflictDoUpdate({ target: schema.apps.slug, set: row });
  return slug;
}
