"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AssetView, GenerationView } from "@/lib/generations";
import { GenerationCard } from "../../../generation-card";
import { postGeneration, useGenerationStreams } from "../../../use-generation-streams";

type Stroke = { r: number; points: [number, number][] };

/**
 * Revise (redraw the whole image to an instruction) or inpaint (paint over a part and say what goes
 * there). Strokes are kept in image pixels, so the mask matches the image whatever its shown size.
 */
export function ImageEditor({
  editUrl,
  images,
  current,
  reviseModels,
  inpaintModels,
  versions,
}: {
  /** Where the change is posted: the result's edit route, or the uploaded image's. */
  editUrl: string;
  images: AssetView[];
  current: AssetView;
  reviseModels: { id: string; name: string; price: string }[];
  /** Inpainting models: priced per started megapixel (fal's FLUX Fill) or per image (Replicate's). */
  inpaintModels: { id: string; name: string; usd: number; perMegapixel: boolean }[];
  versions: GenerationView[];
}) {
  const [mode, setMode] = useState<"revise" | "inpaint">("revise");
  const [reviseId, setReviseId] = useState(reviseModels[0]?.id ?? "");
  const [inpaintId, setInpaintId] = useState(inpaintModels[0]?.id ?? "");
  const modelId = mode === "inpaint" ? inpaintId : reviseId;
  const [instruction, setInstruction] = useState("");
  const [brush, setBrush] = useState(40);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  // The mask is drawn at the size the image really is (as loaded), never the size on record.
  // The mask is painted at the original's pixel size. When that size is known, the editor shows the
  // 1600 px copy, which loads far faster than the full PNG (about 66 KB instead of 1.5 MB).
  const known = current.width && current.height ? { w: current.width, h: current.height } : null;
  const shown = known && current.url.startsWith("/media/") ? `${current.url}?w=1600` : current.url;
  const [size, setSize] = useState<{ w: number; h: number } | null>(known);
  const sizeKnown = known !== null;
  const img = useRef<HTMLImageElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<Stroke | null>(null);
  const { items, add } = useGenerationStreams(versions);

  // Painted area shown over the image in a see-through pink.
  const redraw = useCallback(
    (extra?: Stroke) => {
      const c = canvas.current;
      const ctx = c?.getContext("2d");
      if (!c || !ctx) return;
      ctx.clearRect(0, 0, c.width, c.height);
      paint(ctx, extra ? [...strokes, extra] : strokes, "rgba(255, 40, 120, 0.5)");
    },
    [strokes],
  );
  useEffect(() => redraw(), [redraw, size, mode]);

  // An image that loaded before the page became interactive fires no load event.
  useEffect(() => {
    const el = img.current;
    if (!sizeKnown && el?.complete && el.naturalWidth) setSize({ w: el.naturalWidth, h: el.naturalHeight });
  }, [sizeKnown]);

  /** A pointer position in image pixels, and how many image pixels one screen pixel is. */
  function at(e: React.PointerEvent<HTMLCanvasElement>): { p: [number, number]; scale: number } {
    const rect = e.currentTarget.getBoundingClientRect();
    const scale = e.currentTarget.width / rect.width;
    return { p: [(e.clientX - rect.left) * scale, (e.clientY - rect.top) * scale], scale };
  }

  function down(e: React.PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    const { p, scale } = at(e);
    drawing.current = { r: (brush / 2) * scale, points: [p] };
    redraw(drawing.current);
  }
  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    drawing.current.points.push(at(e).p);
    redraw(drawing.current);
  }
  function up() {
    const s = drawing.current;
    drawing.current = null;
    if (s) setStrokes((prev) => [...prev, s]);
  }

  async function uploadMask(): Promise<string | null> {
    if (!size) return null;
    const c = document.createElement("canvas");
    c.width = size.w;
    c.height = size.h;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, size.w, size.h);
    paint(ctx, strokes, "#fff");
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/png"));
    if (!blob) return null;
    const body = new FormData();
    body.append("file", new File([blob], "mask.png", { type: "image/png" }));
    const res = await fetch("/api/uploads?kind=mask", { method: "POST", body });
    const data = (await res.json().catch(() => ({}))) as { asset?: { id: string }; error?: string };
    if (!res.ok || !data.asset) throw new Error(data.error ?? "The painted area couldn't be saved");
    return data.asset.id;
  }

  async function apply() {
    setError(null);
    setBusy(true);
    try {
      let maskAssetId: string | null = null;
      if (mode === "inpaint") {
        maskAssetId = await uploadMask();
        if (!maskAssetId) throw new Error("The painted area couldn't be saved");
      }
      const res = await postGeneration(editUrl, { assetId: current.id, mode, instruction, modelId, maskAssetId });
      if (!res.ok) throw new Error(res.error);
      add(res.generation);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  const tab = (v: "revise" | "inpaint", label: string) => (
    <button
      type="button"
      onClick={() => setMode(v)}
      className={`rounded-md border px-3 py-1.5 text-sm ${mode === v ? "border-white bg-white text-black" : "border-white/15 text-white/70 hover:bg-white/10"}`}
    >
      {label}
    </button>
  );
  const inpaintPrice = (m: (typeof inpaintModels)[number]) =>
    !m.perMegapixel ? `$${m.usd.toFixed(2)}` : size ? `$${(Math.ceil((size.w * size.h) / 1_000_000) * m.usd).toFixed(2)}` : "…";
  const inpaint = inpaintModels.find((m) => m.id === inpaintId);
  const price = mode === "inpaint" ? (inpaint ? inpaintPrice(inpaint) : null) : reviseModels.find((m) => m.id === reviseId)?.price;
  const ready = instruction.trim() && Boolean(modelId) && (mode === "revise" || (strokes.length > 0 && Boolean(size)));
  const modelSelect = (options: { id: string; label: string }[], value: string, set: (v: string) => void) => (
    <label className="flex items-center gap-2">
      Model
      <select value={value} onChange={(e) => set(e.target.value)} className="rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white">
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="space-y-6">
      {images.length > 1 && (
        <div className="flex gap-2">
          {images.map((a, i) => (
            <Link key={a.id} href={`?asset=${a.id}`} className={`overflow-hidden rounded-md border ${a.id === current.id ? "border-white" : "border-white/15 opacity-60 hover:opacity-100"}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={a.url.startsWith("/media/") ? `${a.url}?w=800` : a.url} alt={`Image ${i + 1}`} className="h-16 w-16 object-cover" />
            </Link>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {tab("revise", "Revise the whole image")}
        {tab("inpaint", "Paint an area to change")}
      </div>

      <div className="relative mx-auto w-fit max-w-full">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          ref={img}
          src={shown}
          alt="Image to edit"
          className="block max-h-[65vh] max-w-full rounded-xl select-none"
          draggable={false}
          onLoad={(e) => !known && setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
        />
        {mode === "inpaint" && size && (
          <canvas
            ref={canvas}
            width={size.w}
            height={size.h}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
            className="absolute inset-0 h-full w-full cursor-crosshair touch-none rounded-xl"
          />
        )}
      </div>

      {mode === "inpaint" ? (
        <div className="flex flex-wrap items-center gap-3 text-sm text-white/60">
          {inpaintModels.length > 0 &&
            modelSelect(
              inpaintModels.map((m) => ({ id: m.id, label: `${m.name} (${inpaintPrice(m)})` })),
              inpaintId,
              setInpaintId,
            )}
          <label className="flex items-center gap-2">
            Brush
            <input type="range" min={8} max={160} value={brush} onChange={(e) => setBrush(Number(e.target.value))} />
          </label>
          <button type="button" onClick={() => setStrokes((s) => s.slice(0, -1))} disabled={!strokes.length} className="rounded-md border border-white/15 px-2 py-1 text-xs hover:bg-white/10 disabled:opacity-40">
            Undo
          </button>
          <button type="button" onClick={() => setStrokes([])} disabled={!strokes.length} className="rounded-md border border-white/15 px-2 py-1 text-xs hover:bg-white/10 disabled:opacity-40">
            Clear
          </button>
          <span className="text-xs text-white/40">Paint over what should change. Everything else stays as it is.</span>
          {!inpaintModels.length && <span className="text-xs text-amber-200">Inpainting needs a fal or Replicate key on the Keys page.</span>}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-sm text-white/60">
          {modelSelect(
            reviseModels.map((m) => ({ id: m.id, label: `${m.name} (${m.price})` })),
            reviseId,
            setReviseId,
          )}
          {!reviseModels.length && <span className="text-xs text-amber-200">Revising needs a fal key on the Keys page.</span>}
        </div>
      )}

      <div className="space-y-2">
        <label className="flex flex-col gap-1 text-sm text-white/60">
          {mode === "inpaint" ? "What should be in the painted area?" : "What should change?"}
          <textarea
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            rows={3}
            maxLength={2000}
            placeholder={mode === "inpaint" ? "A red vintage bicycle leaning on the wall" : "Make it evening with warm street lights, keep everything else the same"}
            className="w-full resize-y rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white outline-none focus:border-white/40"
          />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={apply} disabled={busy || !ready} className="rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-black disabled:opacity-50">
            {busy ? "Starting…" : `Make this change${price ? ` (≈ ${price})` : ""}`}
          </button>
          {mode === "inpaint" && !strokes.length && <span className="text-xs text-white/40">Paint an area first.</span>}
        </div>
        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <p className="text-sm text-white/60">Versions made from this image</p>
        {items.length === 0 ? (
          <p className="text-sm text-white/40">None yet.</p>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((g) => (
              <GenerationCard key={g.id} g={g} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Draws the strokes as round brush lines. */
function paint(ctx: CanvasRenderingContext2D, strokes: Stroke[], color: string) {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const s of strokes) {
    ctx.lineWidth = s.r * 2;
    if (s.points.length === 1) {
      ctx.beginPath();
      ctx.arc(s.points[0][0], s.points[0][1], s.r, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(s.points[0][0], s.points[0][1]);
    for (const [x, y] of s.points.slice(1)) ctx.lineTo(x, y);
    ctx.stroke();
  }
}
