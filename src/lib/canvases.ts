import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { saveBoardAsApp, templateBoard } from "@/lib/apps";
import { runPrivately } from "@/lib/budget";
import { InputError, listGenerations, listModels, type GenerationView } from "@/lib/generations";
import { quoteGraph, runGraph, validateGraph } from "@/lib/graph";
import { INPUTS, OUTPUT, type NodeType } from "@/lib/graph-ports";

// Canvas boards (Phase 6): saved editor state, plus quoting and running all or part of a board
// through the graph engine (graph.ts). Only the person who made a board can open it.

const { canvases } = schema;

/** The editor's state as stored. Loose on purpose: a half-built board saves fine; running checks it. */
const savedGraph = z.object({
  nodes: z
    .array(z.object({ id: z.string().min(1).max(64), type: z.string(), position: z.object({ x: z.number(), y: z.number() }), data: z.record(z.string(), z.unknown()) }))
    .max(100, "A board can have at most 100 nodes"),
  edges: z
    .array(z.object({ id: z.string(), source: z.string(), sourceHandle: z.string().nullish(), target: z.string(), targetHandle: z.string().nullish() }))
    .max(400),
  viewport: z.object({ x: z.number(), y: z.number(), zoom: z.number() }).optional(),
});
export type SavedGraph = z.infer<typeof savedGraph>;
const MAX_GRAPH_BYTES = 500_000;

export async function listCanvases(user: User) {
  return db()
    .select({ id: canvases.id, name: canvases.name, updatedAt: canvases.updatedAt, graph: canvases.graph, privateTo: canvases.privateTo })
    .from(canvases)
    .where(eq(canvases.userId, user.id))
    .orderBy(desc(canvases.updatedAt));
}

/** A new board: empty, or started from a template ("preset:<key>" or "app:<slug>"). */
export async function createCanvas(user: User, opts: { name?: string; template?: string } = {}) {
  const from = opts.template ? await templateBoard(opts.template) : null;
  if (opts.template && !from) throw new InputError("That template doesn't exist");
  const [c] = await db()
    .insert(canvases)
    .values({
      userId: user.id,
      name: opts.name?.trim().slice(0, 80) || from?.name || "Untitled board",
      ...(from ? { graph: { nodes: from.board.nodes, edges: from.board.edges } } : {}),
    })
    .returning();
  return c;
}

/** Saves the board (as last saved) as a one-click app; saving again updates the same app. */
export async function saveCanvasAsApp(user: User, id: string, meta: { name?: unknown; description?: unknown }) {
  const c = await ownCanvas(user, id);
  const g = c.graph as SavedGraph;
  return saveBoardAsApp(
    c.id,
    {
      nodes: g.nodes,
      edges: g.edges.map((e) => ({ id: e.id, source: e.source, sourceHandle: e.sourceHandle ?? null, target: e.target, targetHandle: e.targetHandle ?? "" })),
    },
    { name: String(meta.name ?? c.name), description: String(meta.description ?? "") },
  );
}

export async function getCanvas(user: User, id: string) {
  if (!z.string().uuid().safeParse(id).success) return null;
  const [c] = await db()
    .select()
    .from(canvases)
    .where(and(eq(canvases.id, id), eq(canvases.userId, user.id)));
  return c ?? null;
}

async function ownCanvas(user: User, id: string) {
  const c = await getCanvas(user, id);
  if (!c) throw new InputError("Board not found");
  return c;
}

export async function saveCanvas(user: User, id: string, raw: { name?: unknown; graph?: unknown }) {
  await ownCanvas(user, id);
  const set: Partial<typeof canvases.$inferInsert> = { updatedAt: new Date() };
  if (raw.name !== undefined) {
    const name = String(raw.name).trim().slice(0, 80);
    if (!name) throw new InputError("Give the board a name");
    set.name = name;
  }
  if (raw.graph !== undefined) {
    if (JSON.stringify(raw.graph).length > MAX_GRAPH_BYTES) throw new InputError("This board is too large to save");
    const parsed = savedGraph.safeParse(raw.graph);
    if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid board");
    set.graph = parsed.data;
  }
  await db().update(canvases).set(set).where(eq(canvases.id, id));
}

export async function deleteCanvas(user: User, id: string) {
  await ownCanvas(user, id);
  // Results stay in the library; only the board goes.
  await db().delete(canvases).where(eq(canvases.id, id));
}

// ---------- Quoting and running ----------

export type RunScope = { mode: "all" } | { mode: "node" | "from"; nodeId: string };
const runScope = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("all") }),
  z.object({ mode: z.enum(["node", "from"]), nodeId: z.string() }),
]);

/**
 * The part of the board a run covers: everything ("all"); a node and what feeds it ("node");
 * or a node, what feeds it and everything after it ("from"). Nodes that feed it and haven't
 * changed are reused by the engine, so they cost nothing.
 */
function scopeGraph(graph: SavedGraph, rawScope: unknown) {
  const parsed = runScope.safeParse(rawScope ?? { mode: "all" });
  if (!parsed.success) throw new InputError("Unknown run scope");
  const scope = parsed.data;
  let keep: Set<string>;
  if (scope.mode === "all") {
    keep = new Set(graph.nodes.map((n) => n.id));
  } else {
    if (!graph.nodes.some((n) => n.id === scope.nodeId)) throw new InputError("That node isn't on the board");
    const walk = (start: string[], next: (id: string) => string[]) => {
      const seen = new Set<string>();
      const stack = [...start];
      while (stack.length) {
        const id = stack.pop()!;
        if (seen.has(id)) continue;
        seen.add(id);
        stack.push(...next(id));
      }
      return seen;
    };
    const upstream = (id: string) => graph.edges.filter((e) => e.target === id).map((e) => e.source);
    const downstream = (id: string) => graph.edges.filter((e) => e.source === id).map((e) => e.target);
    const starts = scope.mode === "from" ? [...walk([scope.nodeId], downstream)] : [scope.nodeId];
    keep = walk(starts, upstream); // each started node plus everything feeding it
  }
  if (!keep.size) throw new InputError("The board is empty");
  return {
    // Positions too: a Join plays its clips top to bottom on the board.
    nodes: graph.nodes.filter((n) => keep.has(n.id)).map((n) => ({ id: n.id, type: n.type, data: n.data, position: n.position })),
    edges: graph.edges
      .filter((e) => keep.has(e.source) && keep.has(e.target))
      .map((e) => ({ source: e.source, sourceHandle: e.sourceHandle ?? null, target: e.target, targetHandle: e.targetHandle ?? "" })),
  };
}

export async function quoteCanvas(user: User, id: string, scope: unknown) {
  const c = await ownCanvas(user, id);
  return quoteGraph(user, scopeGraph(c.graph as SavedGraph, scope));
}

export async function runCanvas(user: User, id: string, scope: unknown) {
  const c = await ownCanvas(user, id);
  const { runId, nodes } = await runPrivately(Boolean(c.privateTo), () => runGraph(user, scopeGraph(c.graph as SavedGraph, scope)));
  // Remember each node's latest result (reused ones point at the earlier job).
  const results = { ...c.results };
  for (const n of nodes) if (n.generationId) results[n.nodeId] = n.generationId;
  await db().update(canvases).set({ results, updatedAt: new Date() }).where(eq(canvases.id, id));
  return {
    runId,
    results: await resultViews(results),
    generationIds: nodes.map((n) => n.generationId).filter((x): x is string => Boolean(x)),
    started: nodes.filter((n) => !n.reused).length,
    reused: nodes.filter((n) => n.reused).length,
  };
}

/** Each node's result as a library view (status, cost, outputs). */
export async function resultViews(results: Record<string, string>): Promise<Record<string, GenerationView>> {
  const ids = [...new Set(Object.values(results))];
  if (!ids.length) return {};
  const views = await listGenerations({ ids, limit: ids.length });
  const byId = new Map(views.map((v) => [v.id, v]));
  return Object.fromEntries(Object.entries(results).flatMap(([node, gen]) => (byId.has(gen) ? [[node, byId.get(gen)!]] : [])));
}

// ---------- Boards built by the assistant ----------

/** Every node type the editor offers (Form fields excepted: those are made in the editor). */
export const AGENT_NODE_TYPES = (Object.keys(OUTPUT) as NodeType[]).filter((t) => t !== "field") as [Exclude<NodeType, "field">, ...Exclude<NodeType, "field">[]];
const agentNode = z.object({ id: z.string().min(1).max(64), type: z.enum(AGENT_NODE_TYPES), data: z.record(z.string(), z.unknown()) });
const agentEdge = z.object({ source: z.string(), sourceHandle: z.string().nullish(), target: z.string(), targetHandle: z.string() });
const OUTPUT_HANDLE: Record<string, string> = OUTPUT;

/**
 * A new board from nodes and connections (no positions needed: nodes are laid out left to
 * right by how deep they sit in the graph). Checked like the editor checks it; nothing runs.
 */
export async function createBoardFromNodes(user: User, raw: { name?: unknown; nodes?: unknown; edges?: unknown }) {
  const { placed, list } = await checkAgentBoard(raw);
  const c = await createCanvas(user, { name: typeof raw.name === "string" ? raw.name : "Board from the assistant" });
  await saveCanvas(user, c.id, {
    graph: { nodes: placed, edges: list.map((e) => ({ id: `e-${e.source}-${e.sourceHandle}-${e.target}-${e.targetHandle}`, ...e })) },
  });
  return { id: c.id, name: c.name };
}

/**
 * Replaces an existing board's nodes and connections (the assistant sends the whole board, as
 * get_board shows it, with its changes). Nodes that were already there keep their place; new ones
 * are laid out after them. Checked like create_board; nothing runs, and earlier results stay.
 */
export async function updateBoardFromNodes(user: User, id: string, raw: { name?: unknown; nodes?: unknown; edges?: unknown }) {
  const board = await getCanvas(user, id);
  if (!board) throw new InputError("Board not found");
  const { placed, list } = await checkAgentBoard(raw);
  const before = new Map(((board.graph as { nodes?: { id: string; position?: { x: number; y: number } }[] }).nodes ?? []).map((n) => [n.id, n.position]));
  const right = Math.max(0, ...[...before.values()].map((p) => p?.x ?? 0)) + 380;
  const nodes = placed.map((n) => ({ ...n, position: before.get(n.id) ?? { x: right + n.position.x, y: n.position.y } }));
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : null;
  await saveCanvas(user, id, {
    ...(name ? { name } : {}),
    graph: { nodes, edges: list.map((e) => ({ id: `e-${e.source}-${e.sourceHandle}-${e.target}-${e.targetHandle}`, ...e })) },
  });
  return { id, name: name ?? board.name };
}

/** Checks nodes and connections from the assistant and lays them out (column = depth in the graph). */
async function checkAgentBoard(raw: { nodes?: unknown; edges?: unknown }) {
  const nodes = z.array(agentNode).min(1).max(40).safeParse(raw.nodes);
  if (!nodes.success) throw new InputError(`Nodes: ${nodes.error.issues[0]?.path.join(".")} ${nodes.error.issues[0]?.message}`);
  const edges = z.array(agentEdge).max(120).safeParse(raw.edges ?? []);
  if (!edges.success) throw new InputError(`Edges: ${edges.error.issues[0]?.path.join(".")} ${edges.error.issues[0]?.message}`);
  const list = edges.data.map((e) => ({ ...e, sourceHandle: e.sourceHandle ?? OUTPUT_HANDLE[nodes.data.find((n) => n.id === e.source)?.type ?? ""] ?? null }));
  for (const e of list) {
    const target = nodes.data.find((n) => n.id === e.target);
    if (target && !INPUTS[target.type][e.targetHandle]) {
      throw new InputError(`A ${target.type} node's inputs are: ${Object.keys(INPUTS[target.type]).join(", ") || "none"} (not "${e.targetHandle}")`);
    }
  }
  // Same checks a run makes on wiring and node settings ("Ask when run" images may stay empty).
  const { order } = validateGraph({
    nodes: nodes.data.map((n) => ({ ...n, data: n.type === "image-asset" && !n.data.assetId && n.data.ask ? { ...n.data, assetId: "00000000-0000-4000-8000-000000000000" } : n.data })),
    edges: list,
  });
  // Every model must exist and be set up here (the ids come from list_models).
  const kinds = { image: "image", video: "video", talk: "lipsync" } as const;
  for (const n of nodes.data) {
    const checks: [string, "image" | "video" | "lipsync" | "tts"][] =
      n.type === "talk" ? [[String(n.data.talkModelId), "lipsync"], [String(n.data.voiceModelId), "tts"]] : n.type === "voice" ? [[String(n.data.voiceModelId), "tts"]] : n.type in kinds ? [[String(n.data.modelId), kinds[n.type as keyof typeof kinds]]] : [];
    for (const [mid, kind] of checks) {
      const available = await listModels(kind);
      if (!available.some((m) => m.id === mid)) {
        throw new InputError(`Node "${n.id}": "${mid}" isn't a ${kind} model that's set up. Options: ${available.map((m) => m.id).join(", ")}`);
      }
    }
  }
  // Layout: column = depth in the graph, row = order within the column.
  const depth = new Map<string, number>();
  for (const n of order) depth.set(n.id, Math.max(0, ...list.filter((e) => e.target === n.id).map((e) => (depth.get(e.source) ?? 0) + 1)));
  const rows = new Map<number, number>();
  const placed = nodes.data.map((n) => {
    const d = depth.get(n.id) ?? 0;
    const r = rows.get(d) ?? 0;
    rows.set(d, r + 1);
    return { id: n.id, type: n.type, position: { x: d * 380, y: r * 380 }, data: n.data };
  });
  return { placed, list };
}
