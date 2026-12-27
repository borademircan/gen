"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Icon, IconButton, IconLink, Spinner, cn, type IconName } from "@/components/ui";
import { Modal } from "@/components/ui/overlay";
import { ChatToggle } from "@/components/chat-toggle";
import type { Design, DesignImage } from "@/lib/design";
import { duplicatePage, emptyPage, freshId, layerSchema, MAX_PAGES, pageCanvas, withCanvas, type DesignDoc, type Layer } from "@/lib/design-doc";
import { postGeneration, useGenerationStreams } from "../use-generation-streams";
import { CanvasPanel, LayerPanel, type Change } from "./design-panel";
import { DesignThumb } from "./design-thumb";
import { DesignView } from "./design-view";
import { DESIGN_CHANGED } from "./design-events";
import { PrivateToggle } from "../private-toggle";

// The design editor: the canvas in the middle (drag to move, corner handles to resize, line ends
// to drag) with the design's pages under it, the layers on the left, the selected layer's settings
// on the right. Saves as you edit; Export draws each page to a PNG in the library (a carousel's slides).

type Box = { x: number; y: number; w: number; h: number };
type Hist = { past: DesignDoc[]; now: DesignDoc; future: DesignDoc[]; key: string | null; at: number };
type Corner = "nw" | "ne" | "sw" | "se";
type Drag =
  | { kind: "move"; id: string; sx: number; sy: number; orig: Layer; box: Box; key: string }
  | { kind: "resize"; id: string; sx: number; sy: number; orig: Layer; box: Box; corner: Corner; key: string }
  | { kind: "end"; id: string; sx: number; sy: number; orig: Layer; end: 1 | 2; key: string };

/** Changes with the same key closer together than this (typing, a field's arrows) are one undo step. */
const BURST_MS = 900;
const MAX_STEPS = 100;
/** How close (in screen pixels) an edge or centre has to come to snap to the canvas's edges or middle. */
const SNAP_PX = 8;

const TYPE_ICON: Record<Layer["type"], IconName> = { text: "text", rect: "color", ellipse: "circle", polygon: "triangle", line: "line", image: "image" };

function layerLabel(l: Layer) {
  if (l.name) return l.name;
  if (l.type === "text") return l.text.trim().split("\n")[0].slice(0, 40) || "Text";
  if (l.type === "polygon") return l.star ? "Star" : l.sides === 3 ? "Triangle" : `${l.sides}-sided shape`;
  return { rect: "Rectangle", ellipse: "Ellipse", line: "Line", image: "Image" }[l.type];
}

const newId = (type: string) => `${type}-${Math.random().toString(36).slice(2, 8)}`;

/** The layer's own box on the canvas (a line's is the box its two ends span). */
function frameOf(l: Layer): Box {
  if (l.type === "line") return { x: Math.min(l.x1, l.x2), y: Math.min(l.y1, l.y2), w: Math.abs(l.x2 - l.x1), h: Math.abs(l.y2 - l.y1) };
  return { x: l.x, y: l.y, w: l.w, h: l.type === "text" && l.h === undefined ? l.size * l.lineHeight : l.h! };
}

function round<T extends Record<string, number>>(o: T): T {
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v * 10) / 10])) as T;
}

export function DesignEditor({ design, library, imageUrls }: { design: Design; library: DesignImage[]; imageUrls: Record<string, string> }) {
  const [hist, setHist] = useState<Hist>({ past: [], now: design.doc, future: [], key: null, at: 0 });
  const full = hist.now;
  // The page being edited; undo can take pages away, so it's clamped to the ones there are.
  const [pageWanted, setPage] = useState(0);
  const page = Math.min(pageWanted, full.pages.length - 1);
  const doc = useMemo(() => pageCanvas(full, page), [full, page]);
  const multi = full.pages.length > 1;
  const [name, setName] = useState(design.name);
  const [sel, setSel] = useState<string | null>(null);
  const [images, setImages] = useState<Record<string, string>>(() => ({ ...Object.fromEntries(library.map((i) => [i.id, i.url])), ...imageUrls }));
  const [picked, setPicked] = useState<DesignImage[]>(library);
  // Each layer's box as drawn (text heights, boxes that fit their words): `frame` is the layer, `hit` what you can grab.
  const [boxes, setBoxes] = useState<Record<string, { frame: Box; hit: Box }>>({});
  const [guides, setGuides] = useState<{ v: number[]; h: number[] }>({ v: [], h: [] });
  const [picker, setPicker] = useState<"add" | "replace" | null>(null);
  const [save, setSave] = useState<{ state: "saved" | "saving" | "error"; error?: string }>({ state: "saved" });
  const [note, setNote] = useState<string | null>(null);
  const exports = useGenerationStreams([]);
  const lastExport = exports.items[0];
  // Busy from the click (saving, then asking for the export) until the PNG is made or fails.
  const [starting, setStarting] = useState(false);
  const exporting = starting || Boolean(lastExport && lastExport.status !== "succeeded" && lastExport.status !== "failed");

  const docRef = useRef(doc);
  const fullRef = useRef(full);
  const pageRef = useRef(page);
  useEffect(() => {
    docRef.current = doc;
    fullRef.current = full;
    pageRef.current = page;
  }, [doc, full, page]);
  const drag = useRef<Drag | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 800, h: 800 });

  // ---------- Changes and undo ----------

  /** A change to the whole design (its pages). */
  const changeDoc = useCallback((update: (d: DesignDoc) => DesignDoc, key: string) => {
    setHist((h) => {
      const next = update(h.now);
      if (next === h.now) return h;
      const now = Date.now();
      if (h.key === key && now - h.at < BURST_MS) return { ...h, now: next, key, at: now };
      return { past: [...h.past.slice(1 - MAX_STEPS), h.now], now: next, future: [], key, at: now };
    });
  }, []);
  /** A change to the page being edited. */
  const change: Change = useCallback(
    (update, key) =>
      changeDoc((d) => {
        const p = Math.min(pageRef.current, d.pages.length - 1);
        const cur = pageCanvas(d, p);
        const next = update(cur);
        return next === cur ? d : withCanvas(d, p, next);
      }, `p${pageRef.current}:${key}`),
    [changeDoc],
  );
  const undo = useCallback(() => setHist((h) => (h.past.length ? { past: h.past.slice(0, -1), now: h.past.at(-1)!, future: [h.now, ...h.future], key: null, at: 0 } : h)), []);
  const redo = useCallback(() => setHist((h) => (h.future.length ? { past: [...h.past, h.now], now: h.future[0], future: h.future.slice(1), key: null, at: 0 } : h)), []);

  const update = useCallback(
    (id: string, patch: Record<string, unknown>, key: string) => change((d) => ({ ...d, layers: d.layers.map((l) => (l.id === id ? ({ ...l, ...patch } as Layer) : l)) }), key),
    [change],
  );

  const add = useCallback(
    (raw: Record<string, unknown>) => {
      const layer = layerSchema.parse({ id: newId(String(raw.type)), ...raw });
      change((d) => ({ ...d, layers: [...d.layers, layer] }), `add:${layer.id}`);
      setSel(layer.id);
    },
    [change],
  );

  const remove = useCallback(
    (id: string) => {
      change((d) => ({ ...d, layers: d.layers.filter((l) => l.id !== id) }), `remove:${id}`);
      setSel((s) => (s === id ? null : s));
    },
    [change],
  );

  const duplicate = useCallback(
    (id: string) => {
      const l = docRef.current.layers.find((x) => x.id === id);
      if (!l) return;
      const off = Math.round(Math.min(docRef.current.width, docRef.current.height) * 0.03);
      const moved = (l.type === "line" ? { ...l, x1: l.x1 + off, y1: l.y1 + off, x2: l.x2 + off, y2: l.y2 + off } : { ...l, x: l.x + off, y: l.y + off }) as Layer;
      const copy = { ...moved, id: newId(l.type), name: l.name ? `${l.name} copy`.slice(0, 80) : undefined } as Layer;
      change((d) => {
        const i = d.layers.findIndex((x) => x.id === id);
        return { ...d, layers: [...d.layers.slice(0, i + 1), copy, ...d.layers.slice(i + 1)] };
      }, `dup:${copy.id}`);
      setSel(copy.id);
    },
    [change],
  );

  /** Moves a layer one step towards the front (1) or the back (-1). */
  const restack = useCallback(
    (id: string, by: 1 | -1) =>
      change((d) => {
        const i = d.layers.findIndex((l) => l.id === id);
        const j = i + by;
        if (i < 0 || j < 0 || j >= d.layers.length) return d;
        const layers = [...d.layers];
        [layers[i], layers[j]] = [layers[j], layers[i]];
        return { ...d, layers };
      }, `stack:${id}:${Date.now()}`),
    [change],
  );

  // ---------- New layers ----------

  const addShape = (kind: "text" | "rect" | "ellipse" | "triangle" | "star" | "line") => {
    const { width: W, height: H } = docRef.current;
    const m = Math.min(W, H);
    if (kind === "text") return add({ type: "text", x: W * 0.1, y: H * 0.42, w: W * 0.8, text: "Your text", size: Math.round(m / 11), weight: 800, align: "center", color: "#111827" });
    if (kind === "rect") return add({ type: "rect", x: (W - m * 0.5) / 2, y: (H - m * 0.3) / 2, w: m * 0.5, h: m * 0.3, fill: "#1d2a4d", radius: Math.round(m * 0.02) });
    if (kind === "ellipse") return add({ type: "ellipse", x: (W - m * 0.4) / 2, y: (H - m * 0.4) / 2, w: m * 0.4, h: m * 0.4, fill: "#5ff2ff" });
    if (kind === "triangle" || kind === "star")
      return add({ type: "polygon", x: (W - m * 0.3) / 2, y: (H - m * 0.3) / 2, w: m * 0.3, h: m * 0.3, sides: kind === "star" ? 5 : 3, star: kind === "star", fill: "#f3d98b" });
    return add({ type: "line", x1: W * 0.2, y1: H / 2, x2: W * 0.8, y2: H / 2, color: "#1d2a4d", width: Math.max(4, Math.round(m / 150)) });
  };

  const placeImage = (img: DesignImage) => {
    setImages((m) => ({ ...m, [img.id]: img.url }));
    const target = picker === "replace" && sel ? docRef.current.layers.find((l) => l.id === sel && l.type === "image") : null;
    setPicker(null);
    if (target) return update(target.id, { assetId: img.id }, `img:${target.id}:${Date.now()}`);
    const { width: W, height: H } = docRef.current;
    const ratio = img.width && img.height ? img.width / img.height : 1;
    const w = Math.min(W * 0.8, H * 0.6 * ratio);
    add({ type: "image", assetId: img.id, x: (W - w) / 2, y: (H - w / ratio) / 2, w, h: w / ratio, name: img.label.slice(0, 80) || undefined });
  };

  async function upload(file: File) {
    const body = new FormData();
    body.append("file", file);
    const res = await fetch("/api/uploads", { method: "POST", body }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { asset?: { id: string; url: string; width: number | null; height: number | null }; error?: string } | undefined;
    if (!res?.ok || !data?.asset) return setNote(data?.error ?? "The image couldn't be uploaded");
    const img = { id: data.asset.id, url: data.asset.url, label: file.name.replace(/\.[^.]+$/, "") || "Upload", width: data.asset.width, height: data.asset.height };
    setPicked((p) => [img, ...p]);
    placeImage(img);
  }

  // ---------- Pages ----------

  const goTo = (i: number) => {
    setPage(i);
    setSel(null);
  };

  /** A blank page after the current one, with its background. */
  const addPage = () => {
    const at = pageRef.current + 1;
    changeDoc((d) => {
      if (d.pages.length >= MAX_PAGES) return d;
      const fresh = emptyPage(freshId("page", new Set(d.pages.map((p) => p.id))), d.pages[pageRef.current]?.background);
      return { ...d, pages: [...d.pages.slice(0, at), fresh, ...d.pages.slice(at)] };
    }, `page-add:${Date.now()}`);
    goTo(at);
  };

  const duplicateThisPage = () => {
    if (fullRef.current.pages.length >= MAX_PAGES) return;
    const r = duplicatePage(fullRef.current, pageRef.current, (type) => newId(type));
    changeDoc(() => r.doc, `page-dup:${Date.now()}`);
    goTo(r.index);
  };

  /** Moves the current page one place earlier (-1) or later (1). */
  const movePage = (by: 1 | -1) => {
    const i = pageRef.current;
    const j = i + by;
    if (j < 0 || j >= fullRef.current.pages.length) return;
    changeDoc((d) => {
      const pages = [...d.pages];
      [pages[i], pages[j]] = [pages[j], pages[i]];
      return { ...d, pages };
    }, `page-move:${Date.now()}`);
    setPage(j);
  };

  const removePage = () => {
    const i = pageRef.current;
    const p = fullRef.current.pages[i];
    if (fullRef.current.pages.length < 2 || !p) return;
    if (p.layers.length && !window.confirm(`Delete page ${i + 1} and its ${p.layers.length} layer${p.layers.length === 1 ? "" : "s"}? (Undo brings it back.)`)) return;
    changeDoc((d) => ({ ...d, pages: d.pages.filter((_, j) => j !== i) }), `page-remove:${Date.now()}`);
    goTo(Math.max(0, i - 1));
  };

  // ---------- Saving and export ----------

  const saved = useRef(JSON.stringify({ name: design.name, doc: design.doc }));
  // Set once the design is deleted: nothing saves it again (that would fail, or race the delete).
  const deleted = useRef(false);
  const saveNow = useCallback(async (): Promise<boolean> => {
    if (deleted.current) return false;
    const body = JSON.stringify({ name: name.trim() || "Untitled design", doc: fullRef.current });
    if (body === saved.current) return true;
    setSave({ state: "saving" });
    const res = await fetch(`/api/designs/${design.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { error?: string } | undefined;
    if (!res?.ok) {
      setSave({ state: "error", error: data?.error ?? "Not saved. Check your connection." });
      return false;
    }
    saved.current = body;
    setSave({ state: "saved" });
    return true;
  }, [design.id, name]);

  useEffect(() => {
    const t = setTimeout(() => void saveNow(), 700);
    return () => clearTimeout(t);
  }, [full, name, saveNow]);

  // The Assistant changed this design: load it (one step you can undo), so the next save doesn't put the old copy back.
  useEffect(() => {
    const reload = async () => {
      const res = await fetch(`/api/designs/${design.id}`).catch(() => null);
      const data = (await res?.json().catch(() => null)) as { design?: Design; imageUrls?: Record<string, string> } | null;
      if (!res?.ok || !data?.design) return;
      const fresh = data.design;
      saved.current = JSON.stringify({ name: fresh.name, doc: fresh.doc });
      if (data.imageUrls) setImages((m) => ({ ...m, ...data.imageUrls }));
      setName(fresh.name);
      setHist((h) => (JSON.stringify(h.now) === JSON.stringify(fresh.doc) ? h : { past: [...h.past.slice(1 - MAX_STEPS), h.now], now: fresh.doc, future: [], key: null, at: 0 }));
    };
    window.addEventListener(DESIGN_CHANGED, reload);
    return () => window.removeEventListener(DESIGN_CHANGED, reload);
  }, [design.id]);

  const router = useRouter();
  async function deleteThis() {
    if (!window.confirm(`Delete “${name.trim() || "Untitled design"}”? Its exported PNGs stay in the library.`)) return;
    deleted.current = true;
    const res = await fetch(`/api/designs/${design.id}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) return router.push("/designs");
    deleted.current = false;
    setNote("Couldn't delete the design. Try again.");
  }

  async function exportPng() {
    setStarting(true);
    setNote(null);
    try {
      if (!(await saveNow())) return setNote("Not saved, so nothing was exported. Try again.");
      const r = await postGeneration(`/api/designs/${design.id}/export`);
      if (!r.ok) return setNote(r.error);
      exports.add(r.generation);
    } finally {
      setStarting(false);
    }
  }

  // ---------- Canvas size and measuring ----------

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setRoom({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const scale = Math.max(0.05, Math.min(1, (room.w - 48) / doc.width, (room.h - 48) / doc.height));

  const measure = useCallback((root: ShadowRoot) => {
    const next: Record<string, { frame: Box; hit: Box }> = {};
    for (const l of docRef.current.layers) {
      const el = root.querySelector(`[data-layer="${CSS.escape(l.id)}"]`);
      if (l.type === "text" && el instanceof HTMLElement) {
        const frame = { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
        const inner = el.querySelector("[data-box]");
        next[l.id] = { frame, hit: inner instanceof HTMLElement ? { x: frame.x + inner.offsetLeft, y: frame.y + inner.offsetTop, w: inner.offsetWidth, h: inner.offsetHeight } : frame };
      } else {
        const frame = frameOf(l);
        next[l.id] = { frame, hit: l.type === "line" ? { x: frame.x - 12, y: frame.y - 12, w: frame.w + 24, h: frame.h + 24 } : frame };
      }
    }
    setBoxes(next);
  }, []);

  // ---------- Dragging ----------

  function startDrag(e: ReactPointerEvent, d: Drag) {
    e.stopPropagation();
    e.preventDefault();
    drag.current = d;
    setSel(d.id);
  }

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const dx = (e.clientX - d.sx) / scale;
      const dy = (e.clientY - d.sy) / scale;
      const o = d.orig;
      const { width: W, height: H } = docRef.current;
      if (d.kind === "end" && o.type === "line") {
        return update(d.id, round(d.end === 1 ? { x1: o.x1 + dx, y1: o.y1 + dy } : { x2: o.x2 + dx, y2: o.y2 + dy }), d.key);
      }
      if (d.kind === "move") {
        if (o.type === "line") return update(d.id, round({ x1: o.x1 + dx, y1: o.y1 + dy, x2: o.x2 + dx, y2: o.y2 + dy }), d.key);
        // Snap the box's left, centre or right (and top, middle or bottom) to the canvas's; Alt turns it off.
        let x = d.box.x + dx;
        let y = d.box.y + dy;
        const v: number[] = [];
        const h: number[] = [];
        const tol = SNAP_PX / scale;
        if (!e.altKey) {
          for (const [edge, target] of [[0, 0], [d.box.w / 2, W / 2], [d.box.w, W]] as const)
            if (!v.length && Math.abs(x + edge - target) < tol) {
              x = target - edge;
              v.push(target);
            }
          for (const [edge, target] of [[0, 0], [d.box.h / 2, H / 2], [d.box.h, H]] as const)
            if (!h.length && Math.abs(y + edge - target) < tol) {
              y = target - edge;
              h.push(target);
            }
        }
        setGuides({ v, h });
        // The drawn box can sit inside the layer's (a text box that fits its words): move the layer by the same amount.
        return update(d.id, round({ x: o.x + (x - d.box.x), y: o.y + (y - d.box.y) }), d.key);
      }
      if (d.kind === "resize" && o.type !== "line") {
        let { x, y, w, h } = d.box;
        if (d.corner.includes("e")) w += dx;
        if (d.corner.includes("s")) h += dy;
        if (d.corner.includes("w")) {
          x += dx;
          w -= dx;
        }
        if (d.corner.includes("n")) {
          y += dy;
          h -= dy;
        }
        // Shift keeps the proportions.
        if (e.shiftKey && d.box.w > 0 && d.box.h > 0) {
          const nh = w / (d.box.w / d.box.h);
          if (d.corner.includes("n")) y += h - nh;
          h = nh;
        }
        const patch: Record<string, number> = { x, w: Math.max(4, w) };
        // A text box without a set height grows with its words: only its width changes.
        if (o.type !== "text" || o.h !== undefined) Object.assign(patch, { y, h: Math.max(4, h) });
        return update(d.id, round(patch), d.key);
      }
    };
    const onUp = () => {
      if (!drag.current) return;
      drag.current = null;
      setGuides({ v: [], h: [] });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [scale, update]);

  // ---------- Keyboard ----------

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === "z") {
        e.preventDefault();
        return e.shiftKey ? redo() : undo();
      }
      if (mod && k === "y") {
        e.preventDefault();
        return redo();
      }
      if (e.key === "PageDown" || e.key === "PageUp") {
        e.preventDefault();
        const j = pageRef.current + (e.key === "PageDown" ? 1 : -1);
        if (j >= 0 && j < fullRef.current.pages.length) {
          setPage(j);
          setSel(null);
        }
        return;
      }
      if (!sel) return;
      if (mod && k === "d") {
        e.preventDefault();
        return duplicate(sel);
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        return remove(sel);
      }
      if (e.key === "Escape") return setSel(null);
      const step = e.shiftKey ? 10 : 1;
      const by = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number]>)[e.key];
      if (!by) return;
      e.preventDefault();
      const l = docRef.current.layers.find((x) => x.id === sel);
      if (!l) return;
      const [mx, my] = by;
      update(sel, l.type === "line" ? { x1: l.x1 + mx, y1: l.y1 + my, x2: l.x2 + mx, y2: l.y2 + my } : { x: l.x + mx, y: l.y + my }, `nudge:${sel}`);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sel, undo, redo, duplicate, remove, update]);

  const selected = doc.layers.find((l) => l.id === sel) ?? null;
  const visible = useMemo(() => doc.layers.filter((l) => !l.hidden), [doc.layers]);
  const s = (v: number) => v * scale;

  return (
    <div className="flex h-full min-h-[560px] flex-col gap-3">
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <IconLink href="/designs" icon="back" label="All designs" tip="bottom" variant="ghost" />
        <input
          value={name}
          onChange={(e) => setName(e.target.value.slice(0, 80))}
          aria-label="Design name"
          className="min-w-0 flex-1 rounded-control border border-transparent bg-transparent px-2 py-1 text-title font-semibold text-ink outline-none transition-colors hover:border-line-strong focus:border-line-focus"
        />
        <span className={cn("inline-flex items-center gap-1.5 text-caption", save.state === "error" ? "text-danger" : "text-ink-faint")} role="status">
          <span aria-hidden="true" className={cn("size-1.5 rounded-full", save.state === "error" ? "bg-danger" : save.state === "saving" ? "animate-pulse bg-warning" : "bg-success")} />
          {save.state === "saving" ? "Saving…" : save.state === "error" ? save.error : "Saved"}
        </span>
        <PrivateToggle kind="design" id={design.id} isPrivate={design.isPrivate} variant="ghost" />
        <IconButton icon="trash" label="Delete this design" tip="bottom" variant="danger" onClick={deleteThis} />
        <IconButton icon="undo" label="Undo (⌘Z)" tip="bottom" variant="ghost" onClick={undo} disabled={!hist.past.length} />
        <IconButton icon="redo" label="Redo (⇧⌘Z)" tip="bottom" variant="ghost" onClick={redo} disabled={!hist.future.length} />
        <IconButton icon="export" label={multi ? `Export ${full.pages.length} PNGs (one per page) to the library` : "Export a PNG to the library"} tip="bottom" variant="primary" onClick={exportPng} busy={exporting} disabled={exporting} />
        <ChatToggle />
      </div>
      {(note || lastExport || starting) && (
        <div className="flex shrink-0 flex-wrap items-center gap-3 text-caption" role="status">
          {note && <span className="text-danger">{note}</span>}
          {lastExport?.status === "succeeded" && (
            <Link href={`/library/${lastExport.id}`} className="inline-flex items-center gap-1.5 font-medium text-ink underline-offset-2 hover:underline">
              <Icon name="check" className="size-3.5 text-success" /> Exported{lastExport.assets && lastExport.assets.length > 1 ? ` ${lastExport.assets.length} pages` : ""}. Open it in the library
            </Link>
          )}
          {lastExport?.status === "succeeded" && lastExport.assets.length > 1 && (
            <a href={`/api/designs/${design.id}/pdf`} download className="inline-flex items-center gap-1.5 font-medium text-ink underline-offset-2 hover:underline">
              <Icon name="export" className="size-3.5" /> Download as one PDF (a LinkedIn document carousel)
            </a>
          )}
          {lastExport?.status === "failed" && <span className="text-danger">Export failed: {lastExport.error ?? "unknown error"}</span>}
          {exporting && (
            <span className="inline-flex items-center gap-1.5 text-ink-muted">
              <Spinner className="size-3.5" /> Exporting…
            </span>
          )}
        </div>
      )}

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[auto_minmax(0,1fr)_18rem]">
        {/* New layers: one column of tools */}
        <aside aria-label="Add a layer" className="flex gap-1 self-start rounded-card border border-line bg-surface-1/60 p-1.5 lg:flex-col">
          <IconButton icon="text" label="Add text" size="sm" variant="ghost" shape="square" tip="right" onClick={() => addShape("text")} />
          <IconButton icon="color" label="Add a rectangle" size="sm" variant="ghost" shape="square" tip="right" onClick={() => addShape("rect")} />
          <IconButton icon="circle" label="Add an ellipse" size="sm" variant="ghost" shape="square" tip="right" onClick={() => addShape("ellipse")} />
          <IconButton icon="triangle" label="Add a triangle (or any polygon)" size="sm" variant="ghost" shape="square" tip="right" onClick={() => addShape("triangle")} />
          <IconButton icon="star" label="Add a star" size="sm" variant="ghost" shape="square" tip="right" onClick={() => addShape("star")} />
          <IconButton icon="line" label="Add a line or arrow" size="sm" variant="ghost" shape="square" tip="right" onClick={() => addShape("line")} />
          <IconButton icon="image" label="Add an image" size="sm" variant="ghost" shape="square" tip="right" onClick={() => setPicker("add")} />
        </aside>

        {/* Canvas, with the pages under it */}
        <div className="flex min-h-0 min-w-0 flex-col gap-2">
        <div ref={stage} className="relative flex min-h-[420px] flex-1 items-center justify-center overflow-hidden rounded-card border border-line bg-dots" onPointerDown={() => setSel(null)}>
          <div
            className="relative shadow-float"
            style={{ width: s(doc.width), height: s(doc.height), backgroundImage: doc.background ? undefined : "repeating-conic-gradient(#8883 0 25%, transparent 0 50%)", backgroundSize: "20px 20px" }}
          >
            <DesignView doc={doc} images={images} scale={scale} onDrawn={measure} />
            <div className="absolute inset-0">
              {visible.map((l) => {
                const b = boxes[l.id]?.hit ?? frameOf(l);
                return (
                  <div
                    key={l.id}
                    aria-hidden="true"
                    className="absolute cursor-move"
                    style={{ left: s(b.x), top: s(b.y), width: Math.max(6, s(b.w)), height: Math.max(6, s(b.h)), transform: l.rotation && l.type !== "line" ? `rotate(${l.rotation}deg)` : undefined }}
                    onPointerDown={(e) => startDrag(e, { kind: "move", id: l.id, sx: e.clientX, sy: e.clientY, orig: l, box: boxes[l.id]?.frame ?? frameOf(l), key: `drag:${l.id}:${Date.now()}` })}
                  />
                );
              })}
              {selected && !selected.hidden && <Selection layer={selected} box={boxes[selected.id]?.hit ?? frameOf(selected)} frame={boxes[selected.id]?.frame ?? frameOf(selected)} scale={scale} onStart={startDrag} />}
              {guides.v.map((x) => (
                <div key={`v${x}`} className="pointer-events-none absolute inset-y-0 w-px bg-accent-strong" style={{ left: s(x) }} />
              ))}
              {guides.h.map((y) => (
                <div key={`h${y}`} className="pointer-events-none absolute inset-x-0 h-px bg-accent-strong" style={{ top: s(y) }} />
              ))}
            </div>
          </div>
          <span className="pointer-events-none absolute bottom-2 left-3 font-mono text-micro text-ink-faint tabular-nums">
            {multi && `Page ${page + 1} of ${full.pages.length} · `}
            {doc.width}×{doc.height} · {Math.round(scale * 100)}%
          </span>
        </div>
        <PageStrip
          doc={full}
          page={page}
          images={images}
          onPick={goTo}
          onAdd={addPage}
          onDuplicate={duplicateThisPage}
          onMove={movePage}
          onRemove={removePage}
        />
        </div>

        {/* Layers on top, the selected layer's (or the canvas's) settings below */}
        <div className="flex min-h-0 flex-col gap-3">
          <aside className="flex max-h-[45%] shrink-0 flex-col overflow-hidden rounded-card border border-line bg-surface-1/60">
            <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-line pr-1.5 pl-3">
              <h2 className="text-micro font-medium tracking-wider text-ink-faint uppercase">Layers</h2>
              {selected && (
                <span className="flex items-center gap-0.5">
                  <IconButton icon="copy" label="Duplicate (⌘D)" size="sm" variant="ghost" tip="bottom" onClick={() => duplicate(selected.id)} />
                  <IconButton icon="trash" label="Delete (⌫)" size="sm" variant="ghost" tip="bottom" onClick={() => remove(selected.id)} />
                </span>
              )}
            </div>
            <ul className="min-h-0 flex-1 overflow-y-auto p-1.5" aria-label="Layers, front first">
              {doc.layers.length === 0 && <li className="px-2 py-3 text-caption text-ink-faint">No layers yet. Add one with the tools on the left.</li>}
              {doc.layers
                .map((l, i) => ({ l, i }))
                .reverse()
                .map(({ l, i }) => (
                  <li key={l.id}>
                    <div className={cn("group flex items-center gap-1 rounded-control py-0.5 pr-0.5 pl-1.5 text-caption", l.id === sel ? "bg-white/[0.08] text-ink" : "text-ink-muted hover:bg-white/[0.04]", l.hidden && "opacity-50")}>
                      <button type="button" onClick={() => setSel(l.id)} className="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-left">
                        <Icon name={TYPE_ICON[l.type]} className="size-3.5 shrink-0" />
                        <span className="truncate">{layerLabel(l)}</span>
                      </button>
                      <span className={cn("flex shrink-0 items-center", l.id !== sel && "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100")}>
                        <IconButton icon={l.hidden ? "eyeOff" : "eye"} label={l.hidden ? "Show" : "Hide"} size="sm" variant="ghost" tip="bottom" onClick={() => update(l.id, { hidden: !l.hidden }, `hide:${l.id}:${Date.now()}`)} />
                        <IconButton icon="chevronUp" label="Bring forward" size="sm" variant="ghost" tip="bottom" onClick={() => restack(l.id, 1)} disabled={i === doc.layers.length - 1} />
                        <IconButton icon="chevronDown" label="Send backward" size="sm" variant="ghost" tip="bottom" onClick={() => restack(l.id, -1)} disabled={i === 0} />
                      </span>
                    </div>
                  </li>
                ))}
            </ul>
          </aside>
          <aside className="min-h-0 flex-1 overflow-y-auto rounded-card border border-line bg-surface-1/60">
            {selected ? <LayerPanel key={selected.id} layer={selected} change={change} onPickImage={() => setPicker("replace")} /> : <CanvasPanel doc={doc} change={change} pageLabel={multi ? `Page ${page + 1}` : undefined} />}
          </aside>
        </div>
      </div>

      <Modal open={picker !== null} onClose={() => setPicker(null)} title={picker === "replace" ? "Replace the image" : "Add an image"} description="Pick one from the library, or upload one." size="lg">
        <div className="space-y-3">
          <label className="inline-flex cursor-pointer items-center gap-2 text-caption text-ink-muted" data-tip="Upload an image">
            <span className="inline-flex size-9 items-center justify-center rounded-full border border-line-strong bg-surface-2" aria-hidden="true">
              <Icon name="upload" className="size-4" />
            </span>
            <span className="sr-only">Upload an image</span>
            <input type="file" accept="image/*" className="sr-only" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
          </label>
          {picked.length === 0 && <p className="text-caption text-ink-faint">No images in the library yet.</p>}
          <ul className="grid max-h-[60vh] grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4">
            {picked.map((img) => (
              <li key={img.id}>
                <button type="button" onClick={() => placeImage(img)} title={img.label} className="block aspect-square w-full overflow-hidden rounded-control border border-line bg-surface-2 hover:border-line-focus">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={img.url} alt={img.label} loading="lazy" className="size-full object-cover" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      </Modal>
    </div>
  );
}

/** The design's pages in order: pick one to edit, add, duplicate, reorder or delete pages. */
function PageStrip({
  doc,
  page,
  images,
  onPick,
  onAdd,
  onDuplicate,
  onMove,
  onRemove,
}: {
  doc: DesignDoc;
  page: number;
  images: Record<string, string>;
  onPick: (i: number) => void;
  onAdd: () => void;
  onDuplicate: () => void;
  onMove: (by: 1 | -1) => void;
  onRemove: () => void;
}) {
  const full = doc.pages.length >= MAX_PAGES;
  const h = 64;
  const w = Math.max(28, Math.round((h * doc.width) / doc.height));
  return (
    <div className="flex shrink-0 items-center gap-2 rounded-card border border-line bg-surface-1/60 p-1.5">
      <ol className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto p-0.5" aria-label="Pages">
        {doc.pages.map((p, i) => (
          <li key={p.id} className="shrink-0">
            <button
              type="button"
              onClick={() => onPick(i)}
              aria-current={i === page ? "page" : undefined}
              title={p.name ?? `Page ${i + 1}`}
              className={cn("relative block overflow-hidden rounded-control border bg-dots", i === page ? "border-accent-strong ring-1 ring-accent-strong" : "border-line hover:border-line-focus")}
              style={{ width: w, height: h }}
            >
              <DesignThumb doc={doc} page={i} images={images} />
              <span className="absolute bottom-0.5 left-0.5 rounded-sm bg-black/60 px-1 font-mono text-micro text-white tabular-nums">{i + 1}</span>
            </button>
          </li>
        ))}
        <li className="shrink-0">
          <button
            type="button"
            onClick={onAdd}
            disabled={full}
            data-tip={full ? `Up to ${MAX_PAGES} pages` : "Add a page after this one"}
            aria-label="Add a page"
            className="flex items-center justify-center rounded-control border border-dashed border-line-strong text-ink-muted hover:border-line-focus hover:text-ink disabled:opacity-40"
            style={{ width: w, height: h }}
          >
            <Icon name="plus" className="size-4" />
          </button>
        </li>
      </ol>
      <span className="flex shrink-0 items-center gap-0.5 border-l border-line pl-1.5">
        <IconButton icon="left" label="Move page earlier" size="sm" variant="ghost" tip="top" onClick={() => onMove(-1)} disabled={page === 0} />
        <IconButton icon="right" label="Move page later" size="sm" variant="ghost" tip="top" onClick={() => onMove(1)} disabled={page === doc.pages.length - 1} />
        <IconButton icon="copy" label="Duplicate page" size="sm" variant="ghost" tip="top" onClick={onDuplicate} disabled={full} />
        <IconButton icon="trash" label="Delete page" size="sm" variant="ghost" tip="top" onClick={onRemove} disabled={doc.pages.length < 2} />
      </span>
    </div>
  );
}

/** The selected layer's outline and handles: corners to resize, or a line's two ends. */
function Selection({ layer, box, frame, scale, onStart }: { layer: Layer; box: Box; frame: Box; scale: number; onStart: (e: ReactPointerEvent, d: Drag) => void }) {
  const s = (v: number) => v * scale;
  const handle = "absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-accent-strong bg-white shadow-card";
  if (layer.type === "line") {
    const ends = [
      [1, layer.x1, layer.y1],
      [2, layer.x2, layer.y2],
    ] as const;
    return (
      <>
        {ends.map(([end, x, y]) => (
          <span
            key={end}
            aria-hidden="true"
            className={cn(handle, "cursor-crosshair")}
            style={{ left: s(x), top: s(y) }}
            onPointerDown={(e) => onStart(e, { kind: "end", id: layer.id, sx: e.clientX, sy: e.clientY, orig: layer, end, key: `end:${layer.id}:${Date.now()}` })}
          />
        ))}
      </>
    );
  }
  const corners: [Corner, number, number, string][] = [
    ["nw", 0, 0, "cursor-nwse-resize"],
    ["ne", 1, 0, "cursor-nesw-resize"],
    ["sw", 0, 1, "cursor-nesw-resize"],
    ["se", 1, 1, "cursor-nwse-resize"],
  ];
  return (
    <div className="pointer-events-none absolute" style={{ left: s(box.x), top: s(box.y), width: s(box.w), height: s(box.h), transform: layer.rotation ? `rotate(${layer.rotation}deg)` : undefined }}>
      <div className="absolute inset-0 outline-2 outline-accent-strong" />
      {corners.map(([c, fx, fy, cursor]) => (
        <span
          key={c}
          aria-hidden="true"
          className={cn(handle, "pointer-events-auto", cursor)}
          style={{ left: `${fx * 100}%`, top: `${fy * 100}%` }}
          onPointerDown={(e) => onStart(e, { kind: "resize", id: layer.id, sx: e.clientX, sy: e.clientY, orig: layer, box: frame, corner: c, key: `resize:${layer.id}:${Date.now()}` })}
        />
      ))}
    </div>
  );
}
