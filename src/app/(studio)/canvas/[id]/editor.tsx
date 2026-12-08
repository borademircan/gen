"use client";

import {
  addEdge,
  Background,
  Controls,
  getOutgoers,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { QuotePart } from "@/lib/budget";
import { fieldPutsOutText, INPUTS, OUTPUT, outputOf, SETTINGS, settingOf, type NodeType } from "@/lib/graph-ports";
import type { AssetView, GenerationView } from "@/lib/generations";
import { formatUsd } from "@/lib/pricing";
import { DeleteBoardButton } from "../delete-board-button";
import { EDGE_TYPES } from "./edges";
import { CanvasContext, NODE_TYPES, PORT_COLORS, type RunMode } from "./nodes";
import { defaultData, NODE_LABELS, type AvatarOpt, type CanvasModels, type CharacterOpt, type NodeData } from "./types";

type Saved = { nodes: Node<NodeData>[]; edges: Edge[]; viewport?: { x: number; y: number; zoom: number } };
type Scope = { mode: "all" } | { mode: RunMode; nodeId: string };
type Quote = { parts: QuotePart[]; reusedNodeIds: string[]; waiting?: { nodeId: string; reason: string }[]; totalMicros: number };
const PALETTE: NodeType[] = ["text", "field", "image-asset", "audio-asset", "video-asset", "stock", "avatar", "character", "lora", "image", "inpaint", "read", "write", "video", "bridge", "talk", "voice", "music", "join", "train"];
const TERMINAL = new Set(["succeeded", "failed"]);
const DRAG_TYPE = "application/gen-node";

export function CanvasEditor(props: {
  id: string;
  name: string;
  graph: Saved;
  results: Record<string, GenerationView>;
  models: CanvasModels;
  characters: CharacterOpt[];
  images: AssetView[];
  audios: AssetView[];
  videos: AssetView[];
  avatars: AvatarOpt[];
}) {
  return (
    <ReactFlowProvider>
      <Editor {...props} />
    </ReactFlowProvider>
  );
}

function Editor({ id, name: initialName, graph, results: initialResults, models, characters, images: initialImages, audios: initialAudios, videos, avatars }: Parameters<typeof CanvasEditor>[0]) {
  const [nodes, setNodes, onNodesChange] = useNodesState<Node<NodeData>>(graph.nodes);
  // Colours aren't saved; they follow the port type.
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(graph.edges.map((e) => ({ ...e, type: "removable", style: edgeStyle(e.sourceHandle) })));
  const { screenToFlowPosition, getNodes, getEdges, getViewport } = useReactFlow<Node<NodeData>, Edge>();
  const [name, setName] = useState(initialName);
  const [images, setImages] = useState(initialImages);
  const [audios, setAudios] = useState(initialAudios);
  const [results, setResults] = useState(initialResults);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<{ scope: Scope; quote: Quote | null; error: string | null } | null>(null);
  const [appDialog, setAppDialog] = useState<{ name: string; description: string; busy: boolean; error: string | null; slug: string | null } | null>(null);
  const wrapper = useRef<HTMLDivElement>(null);

  // ---------- Saving ----------

  const lastSaved = useRef(JSON.stringify({ nodes: graph.nodes.map(strip), edges: graph.edges.map(stripEdge) }));
  const save = useCallback(async () => {
    const body = { nodes: getNodes().map(strip), edges: getEdges().map(stripEdge) };
    const json = JSON.stringify(body);
    if (json === lastSaved.current) return true;
    setSaveState("saving");
    const res = await fetch(`/api/canvases/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ graph: { ...body, viewport: getViewport() } }),
    });
    if (!res.ok) {
      setSaveState("error");
      return false;
    }
    lastSaved.current = json;
    setSaveState("saved");
    return true;
  }, [getEdges, getNodes, getViewport, id]);

  // Autosave shortly after any change to nodes or edges.
  useEffect(() => {
    const t = setTimeout(() => void save(), 800);
    return () => clearTimeout(t);
  }, [nodes, edges, save]);

  async function rename(next: string) {
    const trimmed = next.trim();
    if (!trimmed || trimmed === initialName) return;
    await fetch(`/api/canvases/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: trimmed }) });
  }

  // ---------- Editing ----------

  const update = useCallback((nodeId: string, patch: NodeData) => setNodes((ns) => ns.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, ...patch } } : n))), [setNodes]);

  const addNode = useCallback(
    (type: NodeType, position: { x: number; y: number }) =>
      setNodes((ns) => [...ns, { id: `${type}-${crypto.randomUUID().slice(0, 8)}`, type, position, data: defaultData(type, models) }]),
    [models, setNodes],
  );

  /** Only connections the engine would accept: matching port types, within limits, no loops. */
  const isValidConnection = useCallback(
    (c: Connection | Edge) => {
      if (!c.source || !c.target || c.source === c.target || !c.targetHandle) return false;
      const all = getNodes();
      const from = all.find((n) => n.id === c.source);
      const to = all.find((n) => n.id === c.target);
      if (!from || !to) return false;
      // A Form field into a node setting: one field per setting.
      const setting = settingOf(c.targetHandle);
      if (setting) {
        if (from.type !== "field" || fieldPutsOutText(from.data) || !SETTINGS[to.type as NodeType]?.[setting]) return false;
        return !getEdges().some((e) => e.target === c.target && e.targetHandle === c.targetHandle);
      }
      const port = INPUTS[to.type as NodeType]?.[c.targetHandle];
      if (!port || outputOf(from.type as NodeType, from.data) !== port.type) return false;
      const used = getEdges().filter((e) => e.target === c.target && e.targetHandle === c.targetHandle).length;
      if (used >= port.max) return false;
      // A loop: the new edge's target can already reach its source.
      const seen = new Set<string>();
      const reaches = (n: Node<NodeData>): boolean => {
        if (n.id === from.id) return true;
        if (seen.has(n.id)) return false;
        seen.add(n.id);
        return getOutgoers(n, all, getEdges()).some(reaches);
      };
      return !reaches(to);
    },
    [getEdges, getNodes],
  );

  const onConnect = useCallback(
    (c: Connection) => setEdges((es) => addEdge({ ...c, id: `e-${c.source}-${c.sourceHandle}-${c.target}-${c.targetHandle}`, type: "removable", style: edgeStyle(c.sourceHandle) }, es)),
    [setEdges],
  );

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    const type = e.dataTransfer.getData(DRAG_TYPE) as NodeType;
    if (!PALETTE.includes(type)) return;
    addNode(type, screenToFlowPosition({ x: e.clientX, y: e.clientY }));
  }

  function addAtCenter(type: NodeType) {
    const box = wrapper.current?.getBoundingClientRect();
    const pos = box ? screenToFlowPosition({ x: box.left + box.width / 2, y: box.top + box.height / 2 }) : { x: 0, y: 0 };
    // Step each click-added node a little, so several don't land exactly on top of each other.
    const step = (nodes.length % 6) * 24;
    addNode(type, { x: pos.x - 144 + step, y: pos.y - 100 + step });
  }

  // ---------- Running ----------

  async function askToRun(scope: Scope) {
    setDialog({ scope, quote: null, error: null });
    if (!(await save())) return setDialog({ scope, quote: null, error: "Couldn't save the board, so it can't be priced. Try again." });
    const res = await fetch(`/api/canvases/${id}/quote`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(scope) });
    const data = (await res.json().catch(() => ({}))) as Quote & { error?: string };
    setDialog(res.ok ? { scope, quote: data, error: null } : { scope, quote: null, error: data.error ?? "Couldn't price this run" });
  }

  async function confirmRun() {
    if (!dialog?.quote) return;
    setBusy(true);
    const res = await fetch(`/api/canvases/${id}/run`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(dialog.scope) });
    const data = (await res.json().catch(() => ({}))) as { results?: Record<string, GenerationView>; error?: string };
    setBusy(false);
    if (!res.ok || !data.results) return setDialog({ ...dialog, error: data.error ?? "The run didn't start" });
    setResults((prev) => ({ ...prev, ...data.results }));
    setDialog(null);
  }

  // ---------- Saving as an app ----------

  async function saveAsApp() {
    if (!appDialog) return;
    setAppDialog({ ...appDialog, busy: true, error: null });
    if (!(await save())) return setAppDialog({ ...appDialog, busy: false, error: "Couldn't save the board first. Try again." });
    const res = await fetch(`/api/canvases/${id}/app`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: appDialog.name, description: appDialog.description }),
    });
    const data = (await res.json().catch(() => ({}))) as { slug?: string; error?: string };
    setAppDialog({ ...appDialog, busy: false, error: res.ok ? null : (data.error ?? "Couldn't save the app"), slug: data.slug ?? null });
  }
  const askCount = nodes.filter((n) => (n.data.ask && (n.type === "text" || n.type === "image-asset" || n.type === "character")) || n.type === "field").length;

  // Live results: follow every result that's still running.
  const streams = useRef(new Map<string, EventSource>());
  useEffect(() => {
    for (const view of Object.values(results)) {
      if (TERMINAL.has(view.status) || streams.current.has(view.id)) continue;
      const es = new EventSource(`/api/generations/${view.id}/events`);
      streams.current.set(view.id, es);
      es.addEventListener("update", (ev) => {
        const next = JSON.parse((ev as MessageEvent).data) as GenerationView;
        setResults((prev) => Object.fromEntries(Object.entries(prev).map(([node, v]) => [node, v.id === next.id ? next : v])));
        if (TERMINAL.has(next.status)) {
          es.close();
          streams.current.delete(view.id);
        }
      });
      es.addEventListener("error", () => {
        es.close();
        streams.current.delete(view.id);
      });
    }
  }, [results]);
  useEffect(() => {
    const open = streams.current;
    return () => open.forEach((es) => es.close());
  }, []);

  const running = Object.values(results).filter((v) => !TERMINAL.has(v.status)).length;
  const ctx = useMemo(
    () => ({ models, characters, images, results, update, run: (nodeId: string, mode: RunMode) => void askToRun({ mode, nodeId }), addImage: (a: AssetView) => setImages((xs) => [a, ...xs]), audios, addAudio: (a: AssetView) => setAudios((xs) => [a, ...xs]), videos, avatars, busy }),
    // askToRun only reads state through setters and fetches; it doesn't need to be a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [models, characters, images, audios, videos, avatars, results, update, busy],
  );

  return (
    <CanvasContext.Provider value={ctx}>
      <div className="-m-6 flex h-[calc(100vh-0px)] flex-col md:h-screen">
        <header className="flex flex-wrap items-center gap-3 border-b border-white/10 px-4 py-2">
          <Link href="/canvas" className="text-sm text-white/60 hover:text-white">
            ← Boards
          </Link>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={(e) => void rename(e.target.value)}
            className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 py-1 text-sm font-medium hover:border-white/15 focus:border-white/30"
            aria-label="Board name"
          />
          <span className="text-xs text-white/40" role="status">
            {saveState === "saving" ? "Saving…" : saveState === "error" ? "Not saved" : "Saved"}
            {running ? ` · ${running} running` : ""}
          </span>
          <DeleteBoardButton id={id} name={name} leave />
          <button
            onClick={() => setAppDialog({ name, description: "", busy: false, error: null, slug: null })}
            disabled={nodes.length === 0}
            className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/80 hover:bg-white/10 disabled:opacity-50"
          >
            Save as app
          </button>
          <button onClick={() => void askToRun({ mode: "all" })} disabled={busy || nodes.length === 0} className="rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-black disabled:opacity-50">
            Run board
          </button>
        </header>

        <div ref={wrapper} className="relative min-h-0 flex-1" onDragOver={(e) => (e.preventDefault(), (e.dataTransfer.dropEffect = "move"))} onDrop={onDrop}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            isValidConnection={isValidConnection}
            defaultViewport={graph.viewport}
            fitView={!graph.viewport && graph.nodes.length > 0}
            onMoveEnd={() => void save()}
            forceColorMode="dark"
            deleteKeyCode={["Backspace", "Delete"]}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={24} />
            <Controls />
            <MiniMap pannable zoomable className="!bg-neutral-900" />
            <Panel position="top-left">
              <div className="w-44 space-y-1 rounded-xl border border-white/15 bg-neutral-900/95 p-2 shadow-xl">
                <p className="px-1 pb-1 text-[10px] font-medium uppercase tracking-wider text-white/40">Add (drag or click)</p>
                {PALETTE.map((t) => (
                  <button
                    key={t}
                    draggable
                    onDragStart={(e) => (e.dataTransfer.setData(DRAG_TYPE, t), (e.dataTransfer.effectAllowed = "move"))}
                    onClick={() => addAtCenter(t)}
                    className="flex w-full cursor-grab items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-white/80 hover:bg-white/10"
                  >
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: PORT_COLORS[OUTPUT[t]] }} />
                    {NODE_LABELS[t]}
                  </button>
                ))}
                <p className="px-1 pt-1 text-[10px] leading-snug text-white/30">Connect matching colours. Click × on a node or a hovered connection to remove it.</p>
              </div>
            </Panel>
          </ReactFlow>
        </div>
      </div>

      {dialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="Confirm run">
          <div className="w-full max-w-md space-y-3 rounded-xl border border-white/15 bg-neutral-900 p-5">
            <h3 className="font-semibold">{dialog.scope.mode === "all" ? "Run the board" : dialog.scope.mode === "node" ? "Run this node" : "Run from this node"}</h3>
            {!dialog.quote && !dialog.error && <p className="animate-pulse text-sm text-white/60">Pricing…</p>}
            {dialog.error && <p className="text-sm text-red-400">{dialog.error}</p>}
            {dialog.quote && (
              <>
                {dialog.quote.parts.length === 0 ? (
                  <p className="text-sm text-white/70">Nothing has changed, so nothing new needs to run. It&apos;s free.</p>
                ) : (
                  <ul className="max-h-60 space-y-1 overflow-y-auto text-sm">
                    {dialog.quote.parts.map((p, i) => (
                      <li key={i} className="flex justify-between gap-3">
                        <span className="text-white/80">
                          {p.kind === "llm" ? "text" : p.kind} · {p.modelName}
                        </span>
                        <span className="tabular-nums text-white/60">≈ {formatUsd(p.estCostMicros)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {(dialog.quote.waiting ?? []).map((w) => (
                  <p key={w.nodeId} className="text-xs text-amber-300">
                    Not run this time: node “{w.nodeId}” {w.reason}.
                  </p>
                ))}
                {dialog.quote.reusedNodeIds.length > 0 && (
                  <p className="text-xs text-white/40">
                    {dialog.quote.reusedNodeIds.length} unchanged node{dialog.quote.reusedNodeIds.length === 1 ? "" : "s"} reused, at no cost.
                  </p>
                )}
                <p className="flex justify-between border-t border-white/10 pt-2 text-sm font-medium">
                  <span>Estimated total</span>
                  <span className="tabular-nums">{formatUsd(dialog.quote.totalMicros)}</span>
                </p>
              </>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button onClick={() => setDialog(null)} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/80 hover:bg-white/10">
                Cancel
              </button>
              <button onClick={() => void confirmRun()} disabled={!dialog.quote || busy} className="rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-black disabled:opacity-50">
                {busy ? "Starting…" : dialog.quote && dialog.quote.parts.length === 0 ? "Show results" : "Confirm and run"}
              </button>
            </div>
          </div>
        </div>
      )}
      {appDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="Save as app">
          <div className="w-full max-w-md space-y-3 rounded-xl border border-white/15 bg-neutral-900 p-5">
            <h3 className="font-semibold">Save as a one-click app</h3>
            {appDialog.slug ? (
              <p className="text-sm text-white/80">
                Saved.{" "}
                <Link href={`/apps/${appDialog.slug}`} className="underline hover:text-white">
                  Open the app
                </Link>
                . Saving this board again updates the same app.
              </p>
            ) : (
              <>
                <p className="text-xs text-white/50">
                  {askCount
                    ? `The app will ask for ${askCount} thing${askCount === 1 ? "" : "s"}: the Form fields and the nodes marked “Ask when run”. Everything else stays as it is on the board.`
                    : "Nothing on the board asks for input, so the app will run it exactly as it is. Add a Form field for a choice (model, ratio, duration…), or tick “Ask when run” on a Text, Image or Character node."}
                </p>
                <input
                  value={appDialog.name}
                  onChange={(e) => setAppDialog({ ...appDialog, name: e.target.value })}
                  maxLength={40}
                  placeholder="App name"
                  className="w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm"
                  aria-label="App name"
                />
                <textarea
                  value={appDialog.description}
                  onChange={(e) => setAppDialog({ ...appDialog, description: e.target.value })}
                  maxLength={200}
                  rows={2}
                  placeholder="What it does (optional)"
                  className="w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm"
                  aria-label="App description"
                />
              </>
            )}
            {appDialog.error && <p className="text-sm text-red-400">{appDialog.error}</p>}
            <div className="flex justify-end gap-2">
              <button onClick={() => setAppDialog(null)} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/80 hover:bg-white/10">
                {appDialog.slug ? "Close" : "Cancel"}
              </button>
              {!appDialog.slug && (
                <button onClick={() => void saveAsApp()} disabled={appDialog.busy || !appDialog.name.trim()} className="rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-black disabled:opacity-50">
                  {appDialog.busy ? "Saving…" : "Save app"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </CanvasContext.Provider>
  );
}

/** What's saved for a node: no React Flow runtime fields (selection, measured size). */
function strip(n: Node<NodeData>) {
  return { id: n.id, type: n.type ?? "text", position: { x: Math.round(n.position.x), y: Math.round(n.position.y) }, data: n.data };
}
function stripEdge(e: Edge) {
  return { id: e.id, source: e.source, sourceHandle: e.sourceHandle ?? null, target: e.target, targetHandle: e.targetHandle ?? null };
}
function edgeStyle(handle: string | null | undefined) {
  const type = (handle?.split(".")[0] ?? "image") as keyof typeof PORT_COLORS;
  return { stroke: PORT_COLORS[type] ?? "#999", strokeWidth: 2 };
}
