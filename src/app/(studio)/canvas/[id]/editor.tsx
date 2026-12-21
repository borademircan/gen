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
import { ChatToggle } from "@/components/chat-toggle";
import { Button, fieldClass, Icon, IconButton, IconLink, Notice } from "@/components/ui";
import type { QuotePart } from "@/lib/budget";
import { fieldPutsOutText, INPUTS, OUTPUT, outputOf, SETTINGS, settingOf, type NodeType } from "@/lib/graph-ports";
import type { AssetView, GenerationView } from "@/lib/generations";
import { formatUsd } from "@/lib/pricing";
import { CANVAS_CHANGED } from "../canvas-events";
import { DeleteBoardButton } from "../delete-board-button";
import { EDGE_TYPES } from "./edges";
import { CanvasContext, NODE_TYPES, PORT_COLORS, type RunMode } from "./nodes";
import { defaultData, NODE_LABELS, type AvatarOpt, type CanvasModels, type CharacterOpt, type NodeData } from "./types";
import { PrivateToggle } from "../../private-toggle";

type Saved = { nodes: Node<NodeData>[]; edges: Edge[]; viewport?: { x: number; y: number; zoom: number } };
type Scope = { mode: "all" } | { mode: RunMode; nodeId: string };
type Quote = { parts: QuotePart[]; reusedNodeIds: string[]; waiting?: { nodeId: string; reason: string }[]; totalMicros: number };
const PALETTE: NodeType[] = ["text", "field", "image-asset", "audio-asset", "video-asset", "stock", "avatar", "character", "lora", "image", "inpaint", "read", "write", "video", "bridge", "talk", "voice", "music", "join", "train"];
const TERMINAL = new Set(["succeeded", "failed"]);
const DRAG_TYPE = "application/gen-node";

export function CanvasEditor(props: {
  id: string;
  name: string;
  isPrivate: boolean;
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

function Editor({ id, name: initialName, isPrivate, graph, results: initialResults, models, characters, images: initialImages, audios: initialAudios, videos, avatars }: Parameters<typeof CanvasEditor>[0]) {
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
  /** The list of nodes to add, behind its "Add" button until opened. */
  const [adding, setAdding] = useState(false);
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

  // The Assistant changed the board: load it, so the next save doesn't put the old copy back.
  useEffect(() => {
    const reload = async () => {
      const res = await fetch(`/api/canvases/${id}`).catch(() => null);
      const data = (await res?.json().catch(() => null)) as { canvas?: { name: string; graph: Saved }; results?: Record<string, GenerationView> } | null;
      if (!res?.ok || !data?.canvas) return;
      const { name, graph } = data.canvas;
      lastSaved.current = JSON.stringify({ nodes: graph.nodes.map(strip), edges: graph.edges.map(stripEdge) });
      setNodes(graph.nodes);
      setEdges(graph.edges.map((e) => ({ ...e, type: "removable", style: edgeStyle(e.sourceHandle) })));
      setName(name);
      setResults(data.results ?? {});
    };
    window.addEventListener(CANVAS_CHANGED, reload);
    return () => window.removeEventListener(CANVAS_CHANGED, reload);
  }, [id, setNodes, setEdges]);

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
      <div className="-mx-6 -mb-6 flex h-[calc(100dvh-3.5rem)] flex-col lg:-mt-6 lg:h-dvh">
        <header className="flex flex-wrap items-center gap-2 border-b border-line bg-surface-1/80 px-3 py-2 backdrop-blur-xl">
          <IconLink href="/canvas" icon="back" label="Boards" variant="ghost" tip="bottom" />
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={(e) => void rename(e.target.value)}
            className="min-w-0 flex-1 rounded-control border border-transparent bg-transparent px-2.5 py-1.5 text-body font-medium text-ink outline-none transition-colors duration-(--dur-fast) hover:border-line-strong focus:border-line-focus"
            aria-label="Board name"
          />
          <span className={`text-caption ${saveState === "error" ? "text-danger" : "text-ink-faint"}`} role="status">
            {saveState === "saving" ? "Saving…" : saveState === "error" ? "Not saved" : "Saved"}
            {running ? ` · ${running} running` : ""}
          </span>
          <PrivateToggle kind="board" id={id} isPrivate={isPrivate} />
          <DeleteBoardButton id={id} name={name} leave />
          <IconButton
            icon="apps"
            label="Save as app"
            tip="bottom"
            onClick={() => setAppDialog({ name, description: "", busy: false, error: null, slug: null })}
            disabled={nodes.length === 0}
          />
          <IconButton icon="play" label="Run board" variant="flare" tip="end" onClick={() => void askToRun({ mode: "all" })} disabled={busy || nodes.length === 0} />
          <ChatToggle />
        </header>

        <div ref={wrapper} className="relative min-h-0 flex-1 bg-surface-1" onDragOver={(e) => (e.preventDefault(), (e.dataTransfer.dropEffect = "move"))} onDrop={onDrop}>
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
            style={{ background: "transparent" }}
          >
            {/* The node-graph dot grid (the same look as the kit's bg-dots). */}
            <Background gap={22} size={1} color="rgb(255 255 255 / 0.09)" bgColor="var(--color-surface-1)" />
            {/* Zoom controls as a glass capsule. */}
            <Controls
              orientation="horizontal"
              showInteractive
              className="glass-2 !m-4 !flex items-center gap-1 overflow-hidden rounded-full p-1 !shadow-none [&_.react-flow\_\_controls-button]:size-8 [&_.react-flow\_\_controls-button]:rounded-full [&_.react-flow\_\_controls-button]:border-0 [&_.react-flow\_\_controls-button]:bg-transparent [&_.react-flow\_\_controls-button]:text-ink-soft [&_.react-flow\_\_controls-button:hover]:bg-surface-3 [&_.react-flow\_\_controls-button:hover]:text-ink [&_.react-flow\_\_controls-button_svg]:fill-current"
            />
            <MiniMap pannable zoomable bgColor="var(--color-surface-2)" maskColor="rgb(10 10 14 / 0.6)" nodeColor="rgb(255 255 255 / 0.18)" nodeBorderRadius={8} className="glass-2 overflow-hidden rounded-card" />
            <Panel position="top-left">
              <div className={`glass-3 space-y-0.5 rounded-card p-2 ${adding ? "w-48" : ""}`}>
                <button
                  type="button"
                  aria-expanded={adding}
                  aria-label={adding ? "Close the list of nodes" : "Add a node"}
                  onClick={() => setAdding((o) => !o)}
                  className="flex w-full items-center justify-between gap-2 rounded-control px-2 py-1 text-micro font-medium tracking-wider text-ink-faint uppercase transition-colors hover:bg-surface-3 hover:text-ink"
                >
                  {adding ? "Add (drag or click)" : "Add"}
                  <Icon name={adding ? "chevronDown" : "chevronRight"} className="size-3.5 shrink-0" />
                </button>
                {adding && PALETTE.map((t) => (
                  <button
                    key={t}
                    draggable
                    onDragStart={(e) => (e.dataTransfer.setData(DRAG_TYPE, t), (e.dataTransfer.effectAllowed = "move"))}
                    onClick={() => addAtCenter(t)}
                    className="flex w-full cursor-grab items-center gap-2.5 rounded-control px-2 py-1.5 text-left text-caption text-ink-soft transition-colors duration-(--dur-fast) hover:bg-surface-3 hover:text-ink active:cursor-grabbing"
                  >
                    <span className="size-2 shrink-0 rounded-full" style={{ background: PORT_COLORS[OUTPUT[t]], boxShadow: `0 0 8px ${PORT_COLORS[OUTPUT[t]]}` }} />
                    {NODE_LABELS[t]}
                  </button>
                ))}
                {adding && <p className="px-2 pt-1.5 pb-0.5 text-micro leading-snug text-ink-faint">Connect matching colours. Click × on a node or a hovered connection to remove it.</p>}
              </div>
            </Panel>
          </ReactFlow>
        </div>
      </div>

      {dialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-canvas/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Confirm run">
          <div className="glass-3 w-full max-w-md animate-rise space-y-4 rounded-panel p-6 text-ink">
            <h3 className="text-title font-semibold">{dialog.scope.mode === "all" ? "Run the board" : dialog.scope.mode === "node" ? "Run this node" : "Run from this node"}</h3>
            {!dialog.quote && !dialog.error && <p className="animate-pulse text-body text-ink-muted">Pricing…</p>}
            {dialog.error && <Notice tone="danger">{dialog.error}</Notice>}
            {dialog.quote && (
              <>
                {dialog.quote.parts.length === 0 ? (
                  <p className="text-body text-ink-soft">Nothing has changed, so nothing new needs to run. It&apos;s free.</p>
                ) : (
                  <ul className="max-h-60 space-y-1.5 overflow-y-auto rounded-card border border-line bg-surface-1/70 p-3 text-body">
                    {dialog.quote.parts.map((p, i) => (
                      <li key={i} className="flex justify-between gap-3">
                        <span className="text-ink-soft">
                          {p.kind === "llm" ? "text" : p.kind} · {p.modelName}
                        </span>
                        <span className="tabular-nums text-ink-muted">≈ {formatUsd(p.estCostMicros)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {(dialog.quote.waiting ?? []).map((w) => (
                  <p key={w.nodeId} className="text-caption text-warning">
                    Not run this time: node “{w.nodeId}” {w.reason}.
                  </p>
                ))}
                {dialog.quote.reusedNodeIds.length > 0 && (
                  <p className="text-caption text-ink-faint">
                    {dialog.quote.reusedNodeIds.length} unchanged node{dialog.quote.reusedNodeIds.length === 1 ? "" : "s"} reused, at no cost.
                  </p>
                )}
                <p className="flex justify-between border-t border-line pt-3 text-body font-medium">
                  <span>Estimated total</span>
                  <span className="tabular-nums">{formatUsd(dialog.quote.totalMicros)}</span>
                </p>
              </>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" onClick={() => setDialog(null)}>
                Cancel
              </Button>
              <Button variant="primary" onClick={() => void confirmRun()} disabled={!dialog.quote || busy} busy={busy}>
                {busy ? "Starting…" : dialog.quote && dialog.quote.parts.length === 0 ? "Show results" : "Confirm and run"}
              </Button>
            </div>
          </div>
        </div>
      )}
      {appDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-canvas/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Save as app">
          <div className="glass-3 w-full max-w-md animate-rise space-y-4 rounded-panel p-6 text-ink">
            <h3 className="text-title font-semibold">Save as a one-click app</h3>
            {appDialog.slug ? (
              <p className="text-body text-ink-soft">
                Saved.{" "}
                <Link href={`/apps/${appDialog.slug}`} className="text-accent-strong underline hover:text-ink">
                  Open the app
                </Link>
                . Saving this board again updates the same app.
              </p>
            ) : (
              <>
                <p className="text-caption text-ink-muted">
                  {askCount
                    ? `The app will ask for ${askCount} thing${askCount === 1 ? "" : "s"}: the Form fields and the nodes marked “Ask when run”. Everything else stays as it is on the board.`
                    : "Nothing on the board asks for input, so the app will run it exactly as it is. Add a Form field for a choice (model, ratio, duration…), or tick “Ask when run” on a Text, Image or Character node."}
                </p>
                <input
                  value={appDialog.name}
                  onChange={(e) => setAppDialog({ ...appDialog, name: e.target.value })}
                  maxLength={40}
                  placeholder="App name"
                  className={`${fieldClass} h-10`}
                  aria-label="App name"
                />
                <textarea
                  value={appDialog.description}
                  onChange={(e) => setAppDialog({ ...appDialog, description: e.target.value })}
                  maxLength={200}
                  rows={2}
                  placeholder="What it does (optional)"
                  className={`${fieldClass} resize-none py-2.5`}
                  aria-label="App description"
                />
              </>
            )}
            {appDialog.error && <Notice tone="danger">{appDialog.error}</Notice>}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setAppDialog(null)}>
                {appDialog.slug ? "Close" : "Cancel"}
              </Button>
              {!appDialog.slug && (
                <Button variant="primary" onClick={() => void saveAsApp()} disabled={appDialog.busy || !appDialog.name.trim()} busy={appDialog.busy}>
                  {appDialog.busy ? "Saving…" : "Save app"}
                </Button>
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
  return { stroke: PORT_COLORS[type] ?? "var(--color-ink-faint)", strokeWidth: 2 };
}
