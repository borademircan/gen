import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { isDryRun, isPrivateRun, quoteDryRun, type QuotePart } from "@/lib/budget";
import {
  createImageGeneration,
  createReadGeneration,
  createSpeechGeneration,
  createTalkGeneration,
  createVideoGeneration,
  inpaintModels,
  InputError,
  listModels,
  START_IMAGE_TYPES,
  type PendingOutput,
} from "@/lib/generations";
import { applyFields, FIELD_TYPES, fieldPutsOutText, fieldText, INPUTS, outputIndex, outputOf, SETTINGS, settingOf, type FieldType } from "@/lib/graph-ports";
import { estimateSpeechSeconds } from "@/lib/audio";
import { reserveAndCreateGeneration } from "@/lib/budget";
import { deleteCharacter, MIN_TRAINING_PHOTOS } from "@/lib/characters";
import { putObject, readObject } from "@/lib/storage";
import { createSong } from "@/lib/music";
import { makeTriggerWord, trainingCostMicros, trainingModel } from "@/lib/training";
import { RATIOS, RESOLUTIONS } from "@/lib/studio-timeline";
import type { ExtraLora } from "@/lib/providers/types";
import { addWaits, enqueueReady, type Wait } from "@/lib/waits";
import { seenBy } from "@/lib/visible";

// Node graphs (the canvas, Phase 6): a board is a JSON graph of nodes and edges. Running it
// turns each generating node into a job, wired with generation_waits so a node starts once the
// nodes feeding it are done. A node whose settings and inputs haven't changed since an earlier
// run keeps that run's result instead of running (and being paid for) again.

const { generations, assets } = schema;

// ---------- Graph format ----------

const nodeId = z.string().min(1).max(64);
const NODE_DEFS = z.discriminatedUnion("type", [
  z.object({ id: nodeId, type: z.literal("text"), data: z.object({ text: z.string().max(2000) }) }),
  z.object({ id: nodeId, type: z.literal("image-asset"), data: z.object({ assetId: z.string().uuid() }) }),
  z.object({ id: nodeId, type: z.literal("character"), data: z.object({ characterId: z.string().uuid() }) }),
  /** A LoRA from Civitai / Hugging Face (or a .safetensors link), fed into an Image model node. */
  z.object({
    id: nodeId,
    type: z.literal("lora"),
    data: z.object({
      url: z.string().max(2000),
      name: z.string().max(200).default(""),
      triggerWords: z.string().max(500).default(""),
      scale: z.number().default(0.8),
      source: z.string().max(20).nullish(),
      pageUrl: z.string().max(2000).nullish(),
      preview: z.string().max(2000).nullish(),
    }),
  }),
  z.object({
    id: nodeId,
    type: z.literal("image"),
    data: z.object({
      modelId: z.string(),
      prompt: z.string().max(2000).default(""),
      aspectRatio: z.string().nullish(),
      imageSize: z.string().nullish(),
      numImages: z.number().int().min(1).max(4).default(1),
      /** Likeness strength when a character with a trained LoRA is connected. */
      loraScale: z.number().nullish(),
    }),
  }),
  z.object({
    id: nodeId,
    type: z.literal("video"),
    data: z.object({
      modelId: z.string(),
      prompt: z.string().max(2000).default(""),
      duration: z.number().int(),
      resolution: z.string().nullish(),
      ratio: z.string().nullish(),
      generateAudio: z.boolean().default(false),
      /** Animation: voice-over and music on or off (each follows generateAudio when unset), who makes the music, and the voice. */
      voiceOver: z.boolean().nullish(),
      music: z.boolean().nullish(),
      musicEngine: z.enum(["elevenlabs", "suno"]).nullish(),
      voiceModelId: z.string().nullish(),
      voice: z.string().nullish(),
    }),
  }),
  z.object({
    id: nodeId,
    type: z.literal("talk"),
    data: z.object({ talkModelId: z.string(), script: z.string().max(5000).default(""), voiceModelId: z.string(), voice: z.string() }),
  }),
  /**
   * Form field: something the app asks for. A choice type (dropdown, buttons, checkbox, slider) fills
   * the node settings it's connected to; a text type puts out its text, like a Text node.
   */
  z.object({
    id: nodeId,
    type: z.literal("field"),
    data: z.object({
      label: z.string().max(60).default(""),
      fieldType: z.enum(Object.keys(FIELD_TYPES) as [FieldType, ...FieldType[]]).default("dropdown"),
      options: z.array(z.object({ value: z.string().max(200), label: z.string().max(200) })).max(100).default([]),
      /** Its own values (typed options or a slider range) instead of a connected setting's; puts out text. */
      custom: z.boolean().default(false),
      range: z.object({ min: z.number().finite(), max: z.number().finite(), step: z.number().finite().positive() }).optional(),
      value: z.string().max(2000).default(""),
      placeholder: z.string().max(200).default(""),
    }),
  }),
  /** Read image: Claude reads the connected image and writes what the prompt asks for. */
  z.object({ id: nodeId, type: z.literal("read"), data: z.object({ prompt: z.string().max(2000).default("") }) }),
  /** A library audio track (uploaded or generated). */
  z.object({ id: nodeId, type: z.literal("audio-asset"), data: z.object({ assetId: z.string().uuid() }) }),
  /** A library video. */
  z.object({ id: nodeId, type: z.literal("video-asset"), data: z.object({ assetId: z.string().uuid() }) }),
  /**
   * Inpaint: redraws only the area painted on the connected image, to the prompt (the Edit page's
   * inpainting). The mask is painted on the node, for the image it was painted on (`maskFor`).
   */
  z.object({
    id: nodeId,
    type: z.literal("inpaint"),
    data: z.object({
      modelId: z.string().default(""),
      prompt: z.string().max(2000).default(""),
      maskAssetId: z.string().uuid().nullish(),
      maskFor: z.string().uuid().nullish(),
    }),
  }),
  /** Join: the connected clips one after another (top to bottom on the board), with a soundtrack under them (Studio's render). */
  z.object({
    id: nodeId,
    type: z.literal("join"),
    data: z.object({
      ratio: z.enum(RATIOS).default("16:9"),
      resolution: z.enum(RESOLUTIONS).default("720p"),
      /** Keep each clip's own sound under the soundtrack. */
      clipSound: z.boolean().default(true),
      audioVolume: z.number().min(0).max(2).default(1),
    }),
  }),
  /** One of an avatar's images; a Talking clip whose face comes from it speaks with the avatar's voice. */
  z.object({ id: nodeId, type: z.literal("avatar"), data: z.object({ avatarId: z.string().uuid(), assetId: z.string().uuid() }) }),
  /** Write text: Claude writes what the instruction asks, from the connected text (or from scratch). Its text goes on like a Read image node's. */
  z.object({
    id: nodeId,
    type: z.literal("write"),
    data: z.object({ prompt: z.string().max(2000).default(""), /** Written to be spoken (for a Voice node or a talking clip). */ spoken: z.boolean().default(false) }),
  }),
  /** A Pexels photo or clip, imported into the library when picked on the node. */
  z.object({ id: nodeId, type: z.literal("stock"), data: z.object({ kind: z.enum(["photo", "video"]), assetId: z.string().uuid() }) }),
  /**
   * Bridge: a clip that starts on one image and ends on the other. A free job fits both images to
   * the same shape (Studio's frames), then a video model that can end on a frame makes the clip.
   */
  z.object({
    id: nodeId,
    type: z.literal("bridge"),
    data: z.object({
      modelId: z.string(),
      prompt: z.string().max(2000).default(""),
      duration: z.number().int(),
      resolution: z.string().nullish(),
      /** The shape both frames are fitted to. */
      ratio: z.enum(RATIOS).default("16:9"),
      generateAudio: z.boolean().default(false),
    }),
  }),
  /** Train character: a new character from the connected photos, with a LoRA trained on them (minutes, paid). */
  z.object({
    id: nodeId,
    type: z.literal("train"),
    data: z.object({ name: z.string().max(60).default(""), consent: z.boolean().default(false), steps: z.number().int().default(1000) }),
  }),
  /** Voice: speech from a script (the Voice page's text to speech). */
  z.object({
    id: nodeId,
    type: z.literal("voice"),
    data: z.object({ voiceModelId: z.string(), voice: z.string(), script: z.string().max(5000).default(""), speed: z.number().min(0.5).max(2).default(1) }),
  }),
  /** Music: a Suno song or instrumental (the Music page), two takes. */
  z.object({
    id: nodeId,
    type: z.literal("music"),
    data: z.object({
      /** simple: Suno writes the song from a description; custom: a style, your lyrics and a title. */
      mode: z.enum(["simple", "custom"]).default("simple"),
      brief: z.string().max(1000).default(""),
      lyrics: z.string().max(5000).default(""),
      title: z.string().max(80).default(""),
      instrumental: z.boolean().default(false),
      vocalGender: z.enum(["m", "f"]).nullish(),
      lengthS: z.number().int().default(120),
    }),
  }),
]);
const edgeDef = z.object({
  source: nodeId,
  /** "image" (first output) or "image.<n>" for the nth image of a multi-image node. */
  sourceHandle: z.string().nullish(),
  target: nodeId,
  targetHandle: z.string(),
});
const graphDef = z.object({ nodes: z.array(NODE_DEFS).min(1).max(100), edges: z.array(edgeDef).max(400) });

export type GraphNode = z.infer<typeof NODE_DEFS>;
export type GraphEdge = z.infer<typeof edgeDef>;
export type Graph = z.infer<typeof graphDef>;
/** Checks the graph and returns its nodes in run order (each after everything feeding it). */
export function validateGraph(raw: unknown): { graph: Graph; order: GraphNode[] } {
  const parsed = graphDef.safeParse(withFields(raw));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new InputError(`Invalid board: ${issue?.path.join(".")} ${issue?.message ?? ""}`.trim());
  }
  const graph = parsed.data;
  const byId = new Map<string, GraphNode>();
  for (const n of graph.nodes) {
    if (byId.has(n.id)) throw new InputError(`Two nodes share the id "${n.id}"`);
    byId.set(n.id, n);
  }

  const counts = new Map<string, number>();
  for (const e of graph.edges) {
    const from = byId.get(e.source);
    const to = byId.get(e.target);
    if (!from || !to) throw new InputError("A connection points to a node that doesn't exist");
    if (e.source === e.target) throw new InputError("A node can't connect to itself");
    const setting = settingOf(e.targetHandle);
    if (setting) {
      const def = SETTINGS[to.type]?.[setting];
      if (!def) throw new InputError(`A ${to.type} node has no "${setting}" setting`);
      if (from.type !== "field") throw new InputError(`Only a Form field can set the ${def.label.toLowerCase()} of node "${to.id}"`);
      if (fieldPutsOutText(from.data)) throw new InputError(`The form field "${from.data.label || from.id}" puts out text, so it can't set the ${def.label.toLowerCase()}; connect it to a prompt or script`);
      const key = `${e.target}:${e.targetHandle}`;
      if (counts.has(key)) throw new InputError(`The ${def.label.toLowerCase()} of node "${to.id}" has two form fields`);
      counts.set(key, 1);
      continue;
    }
    const port = INPUTS[to.type][e.targetHandle];
    if (!port) throw new InputError(`A ${to.type} node has no "${e.targetHandle}" input`);
    const out = outputOf(from.type, from.data);
    if (out !== port.type) {
      throw new InputError(`Can't connect ${/^[aei]/.test(out) ? "an" : "a"} ${out} to the "${e.targetHandle}" input (it takes ${/^[aei]/.test(port.type) ? "an" : "a"} ${port.type})`);
    }
    if (outputIndex(e.sourceHandle) > 0 && (from.type !== "image" || outputIndex(e.sourceHandle) >= from.data.numImages)) {
      throw new InputError(`Node "${from.id}" has no output ${e.sourceHandle}`);
    }
    const key = `${e.target}:${e.targetHandle}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (counts.get(key)! > port.max) throw new InputError(`The "${e.targetHandle}" input of node "${to.id}" takes at most ${port.max}`);
  }

  // Kahn's algorithm: anything left over is part of a loop.
  const indegree = new Map(graph.nodes.map((n) => [n.id, 0]));
  for (const e of graph.edges) indegree.set(e.target, indegree.get(e.target)! + 1);
  const ready = graph.nodes.filter((n) => indegree.get(n.id) === 0).map((n) => n.id);
  const order: GraphNode[] = [];
  while (ready.length) {
    const id = ready.shift()!;
    order.push(byId.get(id)!);
    for (const e of graph.edges.filter((x) => x.source === id)) {
      indegree.set(e.target, indegree.get(e.target)! - 1);
      if (indegree.get(e.target) === 0) ready.push(e.target);
    }
  }
  if (order.length !== graph.nodes.length) throw new InputError("The board has a loop: a node can't feed back into itself");
  return { graph, order };
}

/** The board with each Form field's value written into the settings it's connected to. */
function withFields(raw: unknown): unknown {
  const r = raw as { nodes?: unknown; edges?: unknown } | null;
  if (!r || typeof r !== "object" || !Array.isArray(r.nodes) || !Array.isArray(r.edges)) return raw;
  return { ...r, nodes: applyFields(r.nodes, r.edges) };
}

// ---------- Running ----------

/** A value flowing along an edge: known now, or the output of a job still to finish. */
type Value =
  | { kind: "text"; text: string; /** a Form field's label: prompts get "Label: text", scripts just the text */ label?: string }
  | { kind: "character"; characterId: string; /** a Train character node's, still training (or not made: a quote) */ training?: boolean }
  | { kind: "asset"; assetId: string }
  | { kind: "lora"; lora: ExtraLora }
  | { kind: "job"; generationId: string; hash: string };

/** waiting: why the node wasn't run this time (it needs a character that's still training). */
export type NodeResult = { nodeId: string; generationId: string | null; reused: boolean; waiting?: string };

const ACTIVE_OR_DONE = ["queued", "running", "finalizing", "succeeded"] as const;

function joinText(...parts: (string | undefined)[]) {
  return parts
    .map((p) => p?.trim())
    .filter(Boolean)
    .join("\n");
}

/**
 * Runs a board. Each generating node becomes a job tagged with the run id, node id and a hash
 * of its settings and inputs; a node whose hash matches an earlier job that hasn't failed
 * reuses that job instead. Nothing starts until every node has been created, so a node that
 * fails its checks cancels the run before anything is spent.
 */
export async function runGraph(
  user: User,
  raw: unknown,
  /**
   * reuse: false makes every node run fresh (one-click apps: running an app again means a new take).
   * meta: extra fields stored on every job (e.g. which app made it).
   */
  opts: { reuse?: boolean; meta?: Record<string, string | number | null> } = {},
): Promise<{ runId: string; nodes: NodeResult[] }> {
  const { graph, order } = validateGraph(raw);
  const runId = randomUUID();
  // Where each node sits on the board (a Join plays its clips top to bottom); boards made without positions keep connection order.
  const positions = new Map<string, { x: number; y: number }>();
  for (const n of (raw as { nodes?: { id?: unknown; position?: { x?: unknown; y?: unknown } }[] }).nodes ?? []) {
    if (typeof n?.id === "string" && typeof n.position?.x === "number" && typeof n.position?.y === "number") positions.set(n.id, { x: n.position.x, y: n.position.y });
  }
  const out = new Map<string, Value[]>(); // node id → its outputs (index = output number)
  // How long each Voice / Music node's track will run (or why it can't be known), for a talking clip that speaks it.
  const trackLength = new Map<string, number | string>();
  const results: NodeResult[] = [];
  // Nodes not run this time because they need a character still training (and everything after them).
  const skipped = new Set<string>();
  // Characters a Train node made in this run, removed again if the run is cancelled.
  const madeCharacters: string[] = [];
  const incoming = (id: string, port: string) => graph.edges.filter((e) => e.target === id && e.targetHandle === port);
  const valueOf = (e: GraphEdge): Value => {
    const outputs = out.get(e.source) ?? [];
    // A running job stands for all its outputs; a finished one lists them.
    const v = outputs[0]?.kind === "job" ? outputs[0] : outputs[outputIndex(e.sourceHandle)];
    if (!v) throw new InputError(`Node "${e.source}" has no output ${e.sourceHandle ?? ""} to pass on`.trim());
    return v;
  };
  // What identifies an input in a node's hash: for a generating node upstream, that node's own
  // hash (the same whether its result is reused or still being made, so unchanged chains stay
  // unchanged on the next run); otherwise the asset, text or character itself.
  const hashes = new Map<string, string>();
  const fingerprint = (e: GraphEdge, v: Value) => {
    const upstream = hashes.get(e.source);
    if (upstream) return `node:${upstream}:${outputIndex(e.sourceHandle)}`;
    if (v.kind === "lora") return `lora:${v.lora.url}:${v.lora.scale}:${v.lora.triggerWords ?? ""}`;
    return v.kind === "asset" ? `asset:${v.assetId}` : v.kind === "text" ? `text:${v.label ?? ""}:${v.text}` : v.kind === "character" ? `char:${v.characterId}` : `job:${v.generationId}`;
  };

  try {
    for (const node of order) {
      if (node.type === "field") {
        // Text fields and custom-value choices add "Label: value" to prompts (just the value to a spoken script); a setting choice is already in the settings it fills.
        if (fieldPutsOutText(node.data)) out.set(node.id, [{ kind: "text", text: String(node.data.value ?? ""), label: String(node.data.label ?? "").trim() || undefined }]);
        continue;
      }
      if (node.type === "text") {
        out.set(node.id, [{ kind: "text", text: node.data.text }]);
        continue;
      }
      if (node.type === "image-asset") {
        out.set(node.id, [{ kind: "asset", assetId: node.data.assetId }]);
        continue;
      }
      if (node.type === "avatar") {
        const [img] = await db()
          .select({ id: schema.avatarImages.assetId })
          .from(schema.avatarImages)
          .where(and(eq(schema.avatarImages.avatarId, node.data.avatarId), eq(schema.avatarImages.assetId, node.data.assetId)));
        const [a] = await db().select({ portrait: schema.avatars.portraitAssetId }).from(schema.avatars).where(and(eq(schema.avatars.id, node.data.avatarId), seenBy(schema.avatars.privateTo, user)));
        if (!a) throw new InputError(`Node "${node.id}": that avatar no longer exists`);
        if (!img && a.portrait !== node.data.assetId) throw new InputError(`Node "${node.id}": that image is no longer one of the avatar's. Pick another`);
        out.set(node.id, [{ kind: "asset", assetId: node.data.assetId }]);
        continue;
      }
      if (node.type === "stock") {
        const [a] = await db().select({ type: assets.type }).from(assets).where(eq(assets.id, node.data.assetId));
        if (a?.type !== (node.data.kind === "video" ? "video" : "image")) throw new InputError(`Node "${node.id}": pick a stock ${node.data.kind} again`);
        out.set(node.id, [{ kind: "asset", assetId: node.data.assetId }]);
        continue;
      }
      if (node.type === "audio-asset" || node.type === "video-asset") {
        const kind = node.type === "audio-asset" ? "audio" : "video";
        const [a] = await db().select({ type: assets.type }).from(assets).where(eq(assets.id, node.data.assetId));
        if (a?.type !== kind) throw new InputError(`Node "${node.id}": pick ${kind === "audio" ? "an audio track" : "a video"} from the library`);
        out.set(node.id, [{ kind: "asset", assetId: node.data.assetId }]);
        continue;
      }
      if (node.type === "character") {
        out.set(node.id, [{ kind: "character", characterId: node.data.characterId }]);
        continue;
      }
      if (node.type === "lora") {
        if (!node.data.url) throw new InputError(`Node "${node.id}": pick a LoRA`);
        const { url, scale, name, triggerWords } = node.data;
        out.set(node.id, [{ kind: "lora", lora: { url, scale, name: name || null, triggerWords: triggerWords || null } }]);
        continue;
      }

      // A node that needs a character still training waits for a later run, as does everything after it.
      const feeds = graph.edges.filter((e) => e.target === node.id);
      const blocked = feeds.find((e) => skipped.has(e.source) || out.get(e.source)?.some((v) => v.kind === "character" && v.training));
      if (blocked) {
        skipped.add(node.id);
        results.push({
          nodeId: node.id,
          generationId: null,
          reused: false,
          waiting: skipped.has(blocked.source) ? `waits for node "${blocked.source}"` : `waits for the character from node "${blocked.source}" to finish training; run it again then`,
        });
        continue;
      }

      // A generating node: gather its inputs, hash them, then reuse or create its job.
      const ports = Object.keys(INPUTS[node.type]).sort();
      const inputs = Object.fromEntries(ports.map((p) => [p, incoming(node.id, p).map((e) => ({ edge: e, value: valueOf(e) }))]));
      const hash = createHash("sha256")
        .update(
          JSON.stringify({
            type: node.type,
            data: node.data,
            inputs: ports.map((p) => [p, inputs[p].map(({ edge, value }) => fingerprint(edge, value))]),
          }),
        )
        .digest("hex");
      hashes.set(node.id, hash);

      const [earlier] = opts.reuse === false ? [] : await db()
        .select({ id: generations.id, status: generations.status, inputs: generations.inputs })
        .from(generations)
        .where(and(sql`${generations.inputs}->>'graphHash' = ${hash}`, inArray(generations.status, [...ACTIVE_OR_DONE]), seenBy(generations.privateTo, user)))
        .orderBy(desc(generations.createdAt))
        .limit(1);
      if (earlier) {
        // Unchanged since an earlier run: pass its outputs on instead of paying again.
        if (node.type === "train") {
          // The character it made; nodes using it wait until its training has finished.
          out.set(node.id, [{ kind: "character", characterId: String(earlier.inputs.characterId), training: earlier.status !== "succeeded" }]);
        } else if (earlier.status === "succeeded" && (node.type === "read" || node.type === "write")) {
          // Text it wrote is passed on as text, like a Text node's.
          out.set(node.id, [{ kind: "text", text: String(earlier.inputs.outputText ?? "") }]);
        } else if (earlier.status === "succeeded") {
          const outputs = await db().select({ id: assets.id }).from(assets).where(eq(assets.generationId, earlier.id)).orderBy(assets.storageKey);
          out.set(node.id, outputs.map((a) => ({ kind: "asset" as const, assetId: a.id })));
        } else {
          out.set(node.id, [{ kind: "job", generationId: earlier.id, hash }]);
        }
        results.push({ nodeId: node.id, generationId: earlier.id, reused: true });
        continue;
      }

      const meta = { ...opts.meta, graphRunId: runId, graphNodeId: node.id, graphHash: hash };
      // A Form field adds "Label: value" to a prompt; a spoken script gets only the value, so the label isn't read aloud.
      const texts = (port: string) => inputs[port]?.map(({ value }) => (value.kind !== "text" ? "" : port === "script" || port === "lyrics" ? value.text : fieldText({ label: value.label, value: value.text }))) ?? [];
      // Text a Read image node is still to write: the job waits for it, then adds it to the prompt.
      const pendingTexts = (port: string): PendingOutput[] =>
        (inputs[port] ?? [])
          .filter(({ value }) => value.kind === "job")
          .map(({ edge, value }) => ({
            sourceGenerationId: (value as { generationId: string }).generationId,
            failMessage: `The text from node "${edge.source}" wasn't written, so node "${node.id}" wasn't run`,
          }));
      const character = inputs.character?.[0]?.value;
      const characterId = character?.kind === "character" ? character.characterId : undefined;
      const pendingOf = (v: Value, idx: number, what: string): PendingOutput | null =>
        v.kind === "job" ? { sourceGenerationId: v.generationId, outputIndex: idx, failMessage: `${what} failed, so node "${node.id}" wasn't run` } : null;

      let generationId: string;
      try {
        if (node.type === "image") {
          const known: string[] = [];
          const pending: PendingOutput[] = [];
          for (const { edge, value } of inputs.images ?? []) {
            const p = pendingOf(value, outputIndex(edge.sourceHandle), `The image from node "${edge.source}"`);
            if (p) pending.push(p);
            else if (value.kind === "asset") known.push(value.assetId);
          }
          const gen = await createImageGeneration(
            user,
            {
              modelId: node.data.modelId,
              prompt: joinText(node.data.prompt, ...texts("prompt")),
              numImages: node.data.numImages,
              aspectRatio: node.data.aspectRatio,
              imageSize: node.data.imageSize,
              loraScale: node.data.loraScale,
              characterId,
              extraLoras: (inputs.loras ?? []).flatMap(({ value }) => (value.kind === "lora" ? [value.lora] : [])),
              inputImageAssetIds: known.length ? known : undefined,
            },
            { enqueue: false, meta, pendingImages: pending, pendingPrompt: pendingTexts("prompt") },
          );
          generationId = gen.id;
        } else if (node.type === "video") {
          const frame = (port: "start" | "end", what: string) => {
            const i = inputs[port]?.[0];
            return {
              assetId: i && i.value.kind === "asset" ? i.value.assetId : undefined,
              from: i ? (pendingOf(i.value, outputIndex(i.edge.sourceHandle), `The ${what} from node "${i.edge.source}"`) ?? undefined) : undefined,
            };
          };
          const start = frame("start", "start frame");
          const end = frame("end", "end frame");
          if (inputs.end?.length && !inputs.start?.length) throw new InputError("An end frame needs a start frame too: connect one");
          const track = (port: "voiceTrack" | "musicTrack", what: string) => {
            const i = inputs[port]?.[0];
            return {
              assetId: i && i.value.kind === "asset" ? i.value.assetId : undefined,
              from: i ? (pendingOf(i.value, outputIndex(i.edge.sourceHandle), `The ${what} from node "${i.edge.source}"`) ?? undefined) : undefined,
            };
          };
          const voiceTrack = track("voiceTrack", "voice track");
          const musicTrack = track("musicTrack", "music track");
          // Animation's sound settings only go to a model that splits sound into a voice-over and music.
          const [vm] = await db().select({ caps: schema.models.capabilities }).from(schema.models).where(eq(schema.models.id, node.data.modelId));
          const split = Boolean(vm?.caps.supportsVoiceScript);
          if (!split && (inputs.voiceTrack?.length || inputs.musicTrack?.length)) throw new InputError("Only Animation takes a voice or music track");
          const voiceOver = node.data.voiceOver ?? node.data.generateAudio;
          const music = node.data.music ?? node.data.generateAudio;
          const ownVoice = Boolean(inputs.voiceTrack?.length);
          const gen = await createVideoGeneration(
            user,
            {
              modelId: node.data.modelId,
              prompt: joinText(node.data.prompt, ...texts("prompt")),
              duration: node.data.duration,
              resolution: node.data.resolution,
              ratio: node.data.ratio,
              generateAudio: node.data.generateAudio,
              startAssetId: start.assetId,
              endAssetId: end.assetId,
              characterId,
              ...(split
                ? {
                    voiceOver,
                    music,
                    musicEngine: node.data.musicEngine ?? null,
                    voiceModelId: voiceOver && !ownVoice ? node.data.voiceModelId || null : null,
                    voice: voiceOver && !ownVoice ? node.data.voice || null : null,
                    voiceAssetId: voiceTrack.assetId,
                    musicAssetId: musicTrack.assetId,
                  }
                : {}),
            },
            { enqueue: false, meta, startFrom: start.from, endFrom: end.from, voiceFrom: voiceTrack.from, musicFrom: musicTrack.from, pendingPrompt: pendingTexts("prompt") },
          );
          generationId = gen.id;
        } else if (node.type === "read") {
          const image = inputs.image?.[0];
          if (!image) throw new InputError("Connect an image to read");
          const imageFrom = pendingOf(image.value, outputIndex(image.edge.sourceHandle), `The image from node "${image.edge.source}"`);
          const gen = await createReadGeneration(
            user,
            {
              prompt: joinText(node.data.prompt, ...texts("prompt")),
              imageAssetId: image.value.kind === "asset" ? image.value.assetId : undefined,
            },
            { enqueue: false, meta, imageFrom: imageFrom ?? undefined, pendingPrompt: pendingTexts("prompt") },
          );
          generationId = gen.id;
        } else if (node.type === "inpaint") {
          const image = inputs.image?.[0];
          if (!image) throw new InputError("Connect the image to change");
          if (image.value.kind !== "asset") throw new InputError("Run the node that makes the image first, then paint the area to change on this node");
          if (!node.data.maskAssetId) throw new InputError("Paint the area to change on the image, then save it");
          if (node.data.maskFor !== image.value.assetId) throw new InputError("The image has changed since the area was painted. Paint it again");
          const models = await inpaintModels();
          const model = models.find((m) => m.id === node.data.modelId) ?? models[0];
          if (!model) throw new InputError("Inpainting needs a fal or Replicate key. Add one on the Keys page");
          const gen = await createImageGeneration(
            user,
            { modelId: model.id, prompt: joinText(node.data.prompt, ...texts("prompt")), numImages: 1, inputImageAssetIds: [image.value.assetId], maskAssetId: node.data.maskAssetId },
            { enqueue: false, meta: { ...meta, revisionOf: image.value.assetId }, pendingPrompt: pendingTexts("prompt") },
          );
          generationId = gen.id;
        } else if (node.type === "join") {
          const gen = await createJoin(user, node, inputs.videos ?? [], inputs.audio?.[0], positions, meta, pendingOf);
          generationId = gen.id;
        } else if (node.type === "write") {
          const instruction = node.data.prompt.trim();
          if (!instruction) throw new InputError("Say what Claude should write");
          const source = texts("text").filter((t) => t.trim());
          const pending = pendingTexts("text");
          const [model] = await listModels("llm");
          if (!model) throw new InputError("Claude isn't set up on this server");
          const gen = await reserveAndCreateGeneration({
            userId: user.id,
            model,
            kind: "llm",
            inputs: {
              // Text still being written is added to the end of the prompt when it's ready.
              prompt: source.length || pending.length ? `${instruction}\n\nText to work from:\n${source.join("\n")}` : instruction,
              imageAssetId: null,
              write: { spoken: node.data.spoken },
              ...meta,
            },
            estCostMicros: 0,
          });
          await addWaits(
            gen.id,
            pending.map((p, i) => ({ slot: `promptText.${i}`, sourceGenerationId: p.sourceGenerationId, outputIndex: p.outputIndex, failMessage: p.failMessage ?? "The text to work from wasn't written" })),
          );
          generationId = gen.id;
        } else if (node.type === "bridge") {
          const gen = await createBridge(user, node, inputs.from?.[0], inputs.to?.[0], joinText(node.data.prompt, ...texts("prompt")), pendingTexts("prompt"), { ...opts.meta, graphRunId: runId, graphNodeId: node.id }, meta, pendingOf);
          generationId = gen.id;
        } else if (node.type === "train") {
          const made = await createTraining(user, node, inputs.photos ?? [], meta);
          if (made.characterId && !isDryRun()) madeCharacters.push(made.characterId);
          out.set(node.id, [{ kind: "character", characterId: made.characterId, training: true }]);
          results.push({ nodeId: node.id, generationId: made.generationId, reused: false });
          continue;
        } else if (node.type === "voice" || node.type === "music") {
          const ports = node.type === "voice" ? ["script"] : ["brief", "lyrics"];
          if (ports.some((p) => pendingTexts(p).length)) {
            // Speech is priced by its script's length, and a song's words go to Suno when it starts, so the text has to be known now.
            throw new InputError(`A ${node.type === "voice" ? "voice's script" : "song's text"} can't come from a Read image node that hasn't run yet. Run that node first, then this one.`);
          }
          const script = node.type === "voice" ? joinText(node.data.script, ...texts("script")) : "";
          trackLength.set(
            node.id,
            node.type === "voice"
              ? estimateSpeechSeconds(script, node.data.speed)
              : node.data.mode === "custom"
                ? node.data.lengthS
                : "A song from Simple mode has no set length. Switch the Music node to Custom and pick a length that fits the clip",
          );
          const gen =
            node.type === "voice"
              ? await createSpeechGeneration(
                  user,
                  { text: script, voiceModelId: node.data.voiceModelId, voice: node.data.voice, speed: node.data.speed },
                  { enqueue: false, meta },
                )
              : await createSong(
                  user,
                  node.data.mode === "simple"
                    ? { mode: "simple", description: joinText(node.data.brief, ...texts("brief")), instrumental: node.data.instrumental }
                    : {
                        mode: "custom",
                        style: joinText(node.data.brief, ...texts("brief")),
                        lyrics: joinText(node.data.lyrics, ...texts("lyrics")) || undefined,
                        title: node.data.title || undefined,
                        instrumental: node.data.instrumental,
                        vocalGender: node.data.vocalGender ?? null,
                        lengthS: node.data.lengthS,
                      },
                  { enqueue: false, meta },
                );
          generationId = gen.id;
        } else {
          if (!inputs.audio?.length && pendingTexts("script").length) {
            // A clip is priced by its script's length, so the script has to be known before it starts.
            throw new InputError("A talking clip's script can't come from a Read image node that hasn't run yet. Run that node first, then this one.");
          }
          const face = inputs.face?.[0];
          const faceFrom = face ? pendingOf(face.value, outputIndex(face.edge.sourceHandle), `The face from node "${face.edge.source}"`) : null;
          // A face from an Avatar node speaks with the avatar's voice.
          const avatarNode = face ? graph.nodes.find((n) => n.id === face.edge.source && n.type === "avatar") : undefined;
          const [avatar] =
            avatarNode?.type === "avatar"
              ? await db()
                  .select({ id: schema.avatars.id, voiceModelId: schema.avatars.voiceModelId, voice: schema.avatars.voice })
                  .from(schema.avatars)
                  .where(and(eq(schema.avatars.id, avatarNode.data.avatarId), seenBy(schema.avatars.privateTo, user)))
              : [];
          // A connected voice track is spoken instead of the script.
          const lengthOf = async (source: string, generationId: string) => {
            const known = trackLength.get(source);
            if (typeof known === "string") throw new InputError(known);
            return known ?? trackSeconds(generationId);
          };
          const track = inputs.audio?.[0];
          const trackFrom = track ? pendingOf(track.value, outputIndex(track.edge.sourceHandle), `The voice track from node "${track.edge.source}"`) : null;
          const gen = await createTalkGeneration(
            user,
            {
              talkModelId: node.data.talkModelId,
              script: joinText(node.data.script, ...texts("script")),
              voiceModelId: avatar?.voiceModelId ?? node.data.voiceModelId,
              voice: avatar?.voice ?? node.data.voice,
              avatarId: avatar?.id,
              imageAssetId: face && face.value.kind === "asset" ? face.value.assetId : undefined,
              audioAssetId: track && track.value.kind === "asset" ? track.value.assetId : undefined,
            },
            { enqueue: false, meta, faceFrom: faceFrom ?? undefined, audioFrom: trackFrom ? { ...trackFrom, seconds: await lengthOf(track!.edge.source, trackFrom.sourceGenerationId) } : undefined },
          );
          generationId = gen.id;
        }
      } catch (e) {
        if (e instanceof InputError) throw new InputError(`Node "${node.id}": ${e.message}`);
        throw e;
      }
      out.set(node.id, [{ kind: "job", generationId, hash }]);
      results.push({ nodeId: node.id, generationId, reused: false });
    }
  } catch (e) {
    // Release whatever this run already reserved; nothing has started yet.
    await db()
      .update(generations)
      .set({ status: "failed", error: "Cancelled: another node on the board couldn't start", completedAt: new Date() })
      .where(and(sql`${generations.inputs}->>'graphRunId' = ${runId}`, eq(generations.status, "queued")));
    // A character made for training that won't happen (its copies of the photos go with it).
    for (const id of madeCharacters) await deleteCharacter(id);
    throw e;
  }

  // Start every job whose inputs are ready (keyframes and voice tracks made inside a node included).
  const created = await db()
    .select({ id: generations.id })
    .from(generations)
    .where(sql`${generations.inputs}->>'graphRunId' = ${runId}`);
  await enqueueReady(created.map((g) => g.id));
  return { runId, nodes: results };
}

/** How long the track an earlier Voice or Music job (still running) is making will run, to price a talking clip that speaks it. */
async function trackSeconds(generationId: string): Promise<number> {
  const [g] = await db().select({ kind: generations.kind, inputs: generations.inputs }).from(generations).where(eq(generations.id, generationId));
  const i = (g?.inputs ?? {}) as { text?: unknown; speed?: unknown; music?: { seconds?: unknown; description?: unknown } };
  if (i.music) {
    if (i.music.description) throw new InputError("A song from Simple mode has no set length. Switch the Music node to Custom and pick a length that fits the clip");
    return Number(i.music.seconds);
  }
  if (typeof i.text === "string") return estimateSpeechSeconds(i.text, Number(i.speed ?? 1));
  throw new InputError("A talking clip can only speak a track from a Voice node, a Music node or the library");
}

type Input = { edge: GraphEdge; value: Value };

/** A Join node's render: its clips in order with the soundtrack under them, made by Studio's renderer once every clip is ready. */
async function createJoin(
  user: User,
  node: Extract<GraphNode, { type: "join" }>,
  clips: Input[],
  soundtrack: Input | undefined,
  positions: Map<string, { x: number; y: number }>,
  meta: Record<string, unknown>,
  pendingOf: (v: Value, idx: number, what: string) => PendingOutput | null,
) {
  if (!clips.length) throw new InputError("Connect the clips to join");
  const at = (e: GraphEdge) => positions.get(e.source) ?? { x: 0, y: Number.MAX_SAFE_INTEGER };
  const ordered = clips.map((c, i) => ({ ...c, i })).sort((a, b) => at(a.edge).y - at(b.edge).y || at(a.edge).x - at(b.edge).x || a.i - b.i);
  const [model] = await db()
    .select()
    .from(schema.models)
    .where(and(eq(schema.models.id, "studio-render"), eq(schema.models.enabled, true)));
  if (!model) throw new InputError("Studio's renderer isn't set up on this server (run the seed)");
  const waits: Wait[] = [];
  const videoAssetIds: (string | null)[] = ordered.map(({ edge, value }, n) => {
    const p = pendingOf(value, outputIndex(edge.sourceHandle), `The clip from node "${edge.source}"`);
    if (p) {
      waits.push({ slot: `videoAssetIds.${n}`, sourceGenerationId: p.sourceGenerationId, outputIndex: p.outputIndex, failMessage: p.failMessage ?? "A clip failed" });
      return null;
    }
    return value.kind === "asset" ? value.assetId : null;
  });
  let audioAssetId: string | null = null;
  if (soundtrack) {
    const p = pendingOf(soundtrack.value, outputIndex(soundtrack.edge.sourceHandle), `The soundtrack from node "${soundtrack.edge.source}"`);
    if (p) waits.push({ slot: "audioAssetId", sourceGenerationId: p.sourceGenerationId, outputIndex: p.outputIndex, failMessage: p.failMessage ?? "The soundtrack failed" });
    else if (soundtrack.value.kind === "asset") audioAssetId = soundtrack.value.assetId;
  }
  const gen = await reserveAndCreateGeneration({
    userId: user.id,
    model,
    kind: "video",
    inputs: {
      prompt: `${ordered.length} clip${ordered.length === 1 ? "" : "s"} joined${soundtrack ? " with a soundtrack" : ""}`,
      join: { ratio: node.data.ratio, resolution: node.data.resolution, clipSound: node.data.clipSound, audioVolume: node.data.audioVolume },
      videoAssetIds,
      audioAssetId,
      ...meta,
    },
    estCostMicros: 0,
  });
  await addWaits(gen.id, waits);
  return gen;
}

/**
 * A Bridge node: a free Studio job fits the two images to one shape, then the video model makes a
 * clip that starts on the first and ends on the second (as Studio's "generate between" does).
 * The frames job carries the run's id but not the node's hash, so only the clip counts as the node's result.
 */
async function createBridge(
  user: User,
  node: Extract<GraphNode, { type: "bridge" }>,
  from: Input | undefined,
  to: Input | undefined,
  prompt: string,
  pendingPrompt: PendingOutput[],
  runMeta: Record<string, string | number | null>,
  meta: Record<string, string | number | null>,
  pendingOf: (v: Value, idx: number, what: string) => PendingOutput | null,
) {
  if (!from || !to) throw new InputError("Connect the image to start from and the image to end on");
  const [frameModel] = await db()
    .select()
    .from(schema.models)
    .where(and(eq(schema.models.id, "studio-frames"), eq(schema.models.enabled, true)));
  const [video] = await db().select().from(schema.models).where(eq(schema.models.id, node.data.modelId));
  if (!frameModel) throw new InputError("Studio isn't set up on this server (run the seed)");
  if (!video || video.kind !== "video" || !video.capabilities.supportsEndImage) throw new InputError("Pick a video model that can end on a given frame");
  const caps = video.capabilities;
  const waits: Wait[] = [];
  const frameAssetIds = [from, to].map(({ edge, value }, n) => {
    const p = pendingOf(value, outputIndex(edge.sourceHandle), `The image from node "${edge.source}"`);
    if (p) waits.push({ slot: `frameAssetIds.${n}`, sourceGenerationId: p.sourceGenerationId, outputIndex: p.outputIndex, failMessage: p.failMessage ?? "An image to bridge failed" });
    return value.kind === "asset" ? value.assetId : null;
  });
  const frames = await reserveAndCreateGeneration({
    userId: user.id,
    model: frameModel,
    kind: "image",
    inputs: {
      prompt: "The two frames a bridge clip starts and ends on",
      numImages: 2,
      frames: { ratio: node.data.ratio, resolution: node.data.resolution === "1080p" ? "1080p" : "720p" },
      frameAssetIds,
      ...runMeta,
    },
    estCostMicros: 0,
  });
  await addWaits(frames.id, waits);
  const fail = "The two images couldn't be fitted to one shape, so the clip wasn't made";
  // The frames set the clip's shape; a model that still asks for a ratio gets the node's when it has it.
  const ratio = caps.startImageForcesRatio ? null : caps.ratios?.includes(node.data.ratio) ? node.data.ratio : (caps.ratios?.[0] ?? null);
  return createVideoGeneration(
    user,
    { modelId: video.id, prompt, duration: node.data.duration, resolution: node.data.resolution, ratio, generateAudio: node.data.generateAudio },
    {
      enqueue: false,
      parentId: isDryRun() ? undefined : frames.id,
      meta,
      startFrom: { sourceGenerationId: frames.id, outputIndex: 0, failMessage: fail },
      endFrom: { sourceGenerationId: frames.id, outputIndex: 1, failMessage: fail },
      pendingPrompt,
    },
  );
}

/**
 * A Train character node: a new character whose photos are the connected images, and a LoRA
 * training job for it (the Characters page's training). A quote makes nothing.
 */
async function createTraining(user: User, node: Extract<GraphNode, { type: "train" }>, photos: Input[], meta: Record<string, unknown>): Promise<{ characterId: string; generationId: string }> {
  const name = node.data.name.trim();
  if (!name) throw new InputError("Give the character a name");
  if (!node.data.consent) throw new InputError("Confirm you have permission to use these photos of the person");
  if (photos.some((p) => p.value.kind !== "asset")) throw new InputError("Run the nodes that make the photos first, then train on them");
  const ids = [...new Set(photos.map((p) => (p.value as { assetId: string }).assetId))];
  if (ids.length < MIN_TRAINING_PHOTOS) throw new InputError(`Training needs at least ${MIN_TRAINING_PHOTOS} different photos; ${ids.length} are connected`);
  const found = await db().select().from(assets).where(inArray(assets.id, ids));
  if (found.length !== ids.length || found.some((a) => a.type !== "image" || !START_IMAGE_TYPES.includes(a.contentType))) {
    throw new InputError("Training photos must be PNG, JPEG or WebP images");
  }
  const model = await trainingModel();
  if (!model) throw new InputError("No training model is set up. Add a fal API key on the Keys page.");
  if (!(model.capabilities.trainingSteps ?? []).includes(node.data.steps)) throw new InputError(`Pick ${(model.capabilities.trainingSteps ?? []).join(", ")} steps`);
  const estCostMicros = trainingCostMicros(model, node.data.steps);
  const inputs = { characterName: name, steps: node.data.steps, triggerWord: makeTriggerWord(name), photoCount: ids.length, ...meta };
  if (isDryRun()) {
    const gen = await reserveAndCreateGeneration({ userId: user.id, model, kind: "train", inputs: { ...inputs, characterId: null }, estCostMicros });
    return { characterId: "", generationId: gen.id };
  }
  // Trained on a private board: the character and its photo copies start private too.
  const privateTo = isPrivateRun() ? user.id : null;
  const [character] = await db().insert(schema.characters).values({ name, createdBy: user.id, consentConfirmedAt: new Date(), privateTo }).returning();
  try {
    // Copies, as the Characters page makes: deleting the character deletes its photos, not the library images they came from.
    for (const [i, id] of ids.entries()) {
      const a = found.find((f) => f.id === id)!;
      const key = `characters/${character.id}/${i}.${a.contentType.split("/")[1] === "jpeg" ? "jpg" : a.contentType.split("/")[1]}`;
      await putObject(key, await readObject(a.storageKey), a.contentType);
      const [copy] = await db()
        .insert(assets)
        .values({ uploadedBy: user.id, type: "image", storageKey: key, contentType: a.contentType, width: a.width, height: a.height, privateTo })
        .returning();
      await db().insert(schema.characterImages).values({ characterId: character.id, assetId: copy.id, sortOrder: i });
    }
  } catch (e) {
    await deleteCharacter(character.id);
    throw e;
  }
  const gen = await reserveAndCreateGeneration({ userId: user.id, model, kind: "train", inputs: { ...inputs, characterId: character.id }, estCostMicros });
  return { characterId: character.id, generationId: gen.id };
}

/**
 * For the assistant: a new character from library photos, with a LoRA trained on them, the same
 * way a Train character node makes one (photos copied, consent recorded). Starts the training.
 */
export async function trainCharacterFromAssets(user: User, a: { name: string; consent: boolean; steps: number; assetIds: string[] }, meta: Record<string, unknown> = {}) {
  const node = { id: "assistant", type: "train" as const, data: { name: a.name, consent: a.consent, steps: a.steps } };
  const edge = { source: "photo", target: "assistant", targetHandle: "photos" };
  const made = await createTraining(user, node, a.assetIds.map((assetId) => ({ edge, value: { kind: "asset" as const, assetId } })), meta);
  if (!isDryRun()) await enqueueReady([made.generationId]);
  return made;
}

/** What running the board would cost: each job it would start, and the nodes it would reuse. */
export async function quoteGraph(
  user: User,
  raw: unknown,
): Promise<{ parts: QuotePart[]; reusedNodeIds: string[]; waiting: { nodeId: string; reason: string }[]; totalMicros: number }> {
  let reused: string[] = [];
  let waiting: { nodeId: string; reason: string }[] = [];
  const parts = await quoteDryRun(async () => {
    const r = await runGraph(user, raw);
    reused = r.nodes.filter((n) => n.reused).map((n) => n.nodeId);
    waiting = r.nodes.flatMap((n) => (n.waiting ? [{ nodeId: n.nodeId, reason: n.waiting }] : []));
  });
  return { parts, reusedNodeIds: reused, waiting, totalMicros: parts.reduce((s, p) => s + p.estCostMicros, 0) };
}
