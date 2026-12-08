import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { quoteDryRun, type QuotePart } from "@/lib/budget";
import {
  createImageGeneration,
  createReadGeneration,
  createSpeechGeneration,
  createTalkGeneration,
  createVideoGeneration,
  InputError,
  type PendingOutput,
} from "@/lib/generations";
import { applyFields, FIELD_TYPES, fieldPutsOutText, fieldText, INPUTS, outputIndex, outputOf, SETTINGS, settingOf, type FieldType } from "@/lib/graph-ports";
import { createSong } from "@/lib/music";
import type { ExtraLora } from "@/lib/providers/types";
import { enqueueReady } from "@/lib/waits";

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
  | { kind: "character"; characterId: string }
  | { kind: "asset"; assetId: string }
  | { kind: "lora"; lora: ExtraLora }
  | { kind: "job"; generationId: string; hash: string };

export type NodeResult = { nodeId: string; generationId: string | null; reused: boolean };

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
  const out = new Map<string, Value[]>(); // node id → its outputs (index = output number)
  const results: NodeResult[] = [];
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
        .where(and(sql`${generations.inputs}->>'graphHash' = ${hash}`, inArray(generations.status, [...ACTIVE_OR_DONE])))
        .orderBy(desc(generations.createdAt))
        .limit(1);
      if (earlier) {
        // Unchanged since an earlier run: pass its outputs on instead of paying again.
        if (earlier.status === "succeeded" && node.type === "read") {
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
          const start = inputs.start?.[0];
          const startFrom = start ? pendingOf(start.value, outputIndex(start.edge.sourceHandle), `The start frame from node "${start.edge.source}"`) : null;
          const gen = await createVideoGeneration(
            user,
            {
              modelId: node.data.modelId,
              prompt: joinText(node.data.prompt, ...texts("prompt")),
              duration: node.data.duration,
              resolution: node.data.resolution,
              ratio: node.data.ratio,
              generateAudio: node.data.generateAudio,
              startAssetId: start && start.value.kind === "asset" ? start.value.assetId : undefined,
              characterId,
            },
            { enqueue: false, meta, startFrom: startFrom ?? undefined, pendingPrompt: pendingTexts("prompt") },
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
        } else if (node.type === "voice" || node.type === "music") {
          const ports = node.type === "voice" ? ["script"] : ["brief", "lyrics"];
          if (ports.some((p) => pendingTexts(p).length)) {
            // Speech is priced by its script's length, and a song's words go to Suno when it starts, so the text has to be known now.
            throw new InputError(`A ${node.type === "voice" ? "voice's script" : "song's text"} can't come from a Read image node that hasn't run yet. Run that node first, then this one.`);
          }
          const gen =
            node.type === "voice"
              ? await createSpeechGeneration(
                  user,
                  { text: joinText(node.data.script, ...texts("script")), voiceModelId: node.data.voiceModelId, voice: node.data.voice, speed: node.data.speed },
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
          if (pendingTexts("script").length) {
            // A clip is priced by its script's length, so the script has to be known before it starts.
            throw new InputError("A talking clip's script can't come from a Read image node that hasn't run yet. Run that node first, then this one.");
          }
          const face = inputs.face?.[0];
          const faceFrom = face ? pendingOf(face.value, outputIndex(face.edge.sourceHandle), `The face from node "${face.edge.source}"`) : null;
          const gen = await createTalkGeneration(
            user,
            {
              talkModelId: node.data.talkModelId,
              script: joinText(node.data.script, ...texts("script")),
              voiceModelId: node.data.voiceModelId,
              voice: node.data.voice,
              imageAssetId: face && face.value.kind === "asset" ? face.value.assetId : undefined,
            },
            { enqueue: false, meta, faceFrom: faceFrom ?? undefined },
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

/** What running the board would cost: each job it would start, and the nodes it would reuse. */
export async function quoteGraph(user: User, raw: unknown): Promise<{ parts: QuotePart[]; reusedNodeIds: string[]; totalMicros: number }> {
  let reused: string[] = [];
  const parts = await quoteDryRun(async () => {
    const r = await runGraph(user, raw);
    reused = r.nodes.filter((n) => n.reused).map((n) => n.nodeId);
  });
  return { parts, reusedNodeIds: reused, totalMicros: parts.reduce((s, p) => s + p.estCostMicros, 0) };
}
