"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AssetView, GenerationView } from "@/lib/generations";
import { OUTPAINT_SHAPES, planOutpaint, type OutpaintShape } from "@/lib/outpaint-shape";
import { ButtonGroup, Card, EmptyState, Field, Icon, IconButton, Section, Select, Slider, Spinner, Tabs, Textarea, iconButtonClass, type IconName } from "@/components/ui";
import { GenerationCard } from "../../../generation-card";
import { postGeneration, useGenerationStreams } from "../../../use-generation-streams";

type Stroke = { r: number; points: [number, number][] };
type Mode = "revise" | "inpaint" | "outpaint" | "faceswap" | "upscale" | "remove-background";
type PricedModel = { id: string; name: string; price: string };
type InpaintModel = { id: string; name: string; usd: number; perMegapixel: boolean };

const MODES: { id: Mode; label: string; icon: IconName }[] = [
  { id: "revise", label: "Revise the whole image", icon: "wand" },
  { id: "inpaint", label: "Paint an area to change", icon: "edit" },
  { id: "outpaint", label: "Extend the image", icon: "expand" },
  { id: "faceswap", label: "Swap the face", icon: "character" },
  { id: "upscale", label: "Upscale", icon: "zoomIn" },
  { id: "remove-background", label: "Remove background", icon: "layers" },
];

const thumb = (a: AssetView) => (a.url.startsWith("/media/") ? `${a.url}?w=800` : a.url);

/**
 * Revise (redraw the whole image to an instruction), inpaint (paint over a part and say what goes
 * there), extend it to a new shape, put another face on it, upscale it or cut out its background.
 * Strokes are kept in image pixels, so the mask matches the image whatever its shown size.
 */
export function ImageEditor({
  editUrl,
  images,
  current,
  reviseModels,
  inpaintModels,
  faceSwapModels,
  upscaleModels,
  removeBackgroundModels,
  faceChoices,
  versions,
}: {
  /** Where the change is posted: the result's edit route, or the uploaded image's. */
  editUrl: string;
  images: AssetView[];
  current: AssetView;
  reviseModels: PricedModel[];
  /** Inpainting models (also used to extend): priced per started megapixel (fal's FLUX Fill) or per image (Replicate's). */
  inpaintModels: InpaintModel[];
  faceSwapModels: PricedModel[];
  upscaleModels: PricedModel[];
  removeBackgroundModels: PricedModel[];
  /** Recent library images to take a face from. */
  faceChoices: AssetView[];
  versions: GenerationView[];
}) {
  const [mode, setMode] = useState<Mode>("revise");
  const [reviseId, setReviseId] = useState(reviseModels[0]?.id ?? "");
  const [inpaintId, setInpaintId] = useState(inpaintModels[0]?.id ?? "");
  const [faceModelId, setFaceModelId] = useState(faceSwapModels[0]?.id ?? "");
  const [shape, setShape] = useState<OutpaintShape>("zoom");
  const [faces, setFaces] = useState<AssetView[]>(faceChoices.filter((a) => a.id !== current.id));
  const [faceId, setFaceId] = useState<string | null>(null);
  const [instruction, setInstruction] = useState("");
  const [brush, setBrush] = useState(40);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  // The mask is painted at the original's pixel size. When that size is known, the editor shows the
  // 1600 px copy, which loads far faster than the full PNG (about 66 KB instead of 1.5 MB).
  const known = current.width && current.height ? { w: current.width, h: current.height } : null;
  const shown = known && current.url.startsWith("/media/") ? `${current.url}?w=1600` : current.url;
  const [size, setSize] = useState<{ w: number; h: number } | null>(known);
  const sizeKnown = known !== null;
  const img = useRef<HTMLImageElement>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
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

  /** A face photo from this computer: uploaded to the library, then picked. */
  async function uploadFace(file: File) {
    setError(null);
    setUploading(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/uploads", { method: "POST", body });
      const data = (await res.json().catch(() => ({}))) as { asset?: AssetView; error?: string };
      if (!res.ok || !data.asset) throw new Error(data.error ?? "The photo couldn't be uploaded");
      const asset = data.asset;
      setFaces((prev) => [asset, ...prev.filter((a) => a.id !== asset.id)]);
      setFaceId(asset.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The photo couldn't be uploaded");
    } finally {
      setUploading(false);
    }
  }

  const modelIdFor: Record<Mode, string> = {
    revise: reviseId,
    inpaint: inpaintId,
    outpaint: inpaintId,
    faceswap: faceModelId,
    upscale: upscaleModels[0]?.id ?? "",
    "remove-background": removeBackgroundModels[0]?.id ?? "",
  };
  const modelId = modelIdFor[mode];

  async function apply() {
    setError(null);
    setBusy(true);
    try {
      let maskAssetId: string | null = null;
      if (mode === "inpaint") {
        maskAssetId = await uploadMask();
        if (!maskAssetId) throw new Error("The painted area couldn't be saved");
      }
      const res = await postGeneration(editUrl, {
        assetId: current.id,
        mode,
        instruction,
        modelId,
        maskAssetId,
        ...(mode === "outpaint" ? { shape } : {}),
        ...(mode === "faceswap" ? { faceAssetId: faceId } : {}),
      });
      if (!res.ok) throw new Error(res.error);
      add(res.generation);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  const megapixelPrice = (m: InpaintModel, w: number, h: number) => (!m.perMegapixel ? `$${m.usd.toFixed(2)}` : `$${(Math.ceil((w * h) / 1_000_000) * m.usd).toFixed(2)}`);
  const inpaint = inpaintModels.find((m) => m.id === inpaintId);
  const plan = size ? planOutpaint(size.w, size.h, shape) : null;

  let price: string | null | undefined = null;
  if (mode === "inpaint") price = inpaint && size ? megapixelPrice(inpaint, size.w, size.h) : null;
  else if (mode === "outpaint") price = inpaint && plan ? megapixelPrice(inpaint, plan.width, plan.height) : null;
  else if (mode === "revise") price = reviseModels.find((m) => m.id === reviseId)?.price;
  else if (mode === "faceswap") price = faceSwapModels.find((m) => m.id === faceModelId)?.price;
  else if (mode === "upscale") price = upscaleModels[0]?.price;
  else price = removeBackgroundModels[0]?.price;

  const ready =
    Boolean(modelId) &&
    (mode === "revise"
      ? Boolean(instruction.trim())
      : mode === "inpaint"
        ? Boolean(instruction.trim()) && strokes.length > 0 && Boolean(size)
        : mode === "outpaint"
          ? Boolean(plan)
          : mode === "faceswap"
            ? Boolean(faceId)
            : true);

  const modelSelect = (options: { id: string; label: string }[], value: string, set: (v: string) => void) => (
    <Field label="Model" className="min-w-56">
      <Select value={value} onChange={(e) => set(e.target.value)}>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </Select>
    </Field>
  );
  const needsKey = (what: string, key: string) => (
    <span className="inline-flex items-center gap-1.5 text-caption text-warning">
      <Icon name="warning" className="size-3.5" />
      {what} needs a {key} key on the Keys page.
    </span>
  );

  const buttonLabel: Record<Mode, string> = {
    revise: "Make this change",
    inpaint: "Make this change",
    outpaint: "Extend",
    faceswap: "Swap the face",
    upscale: "Upscale",
    "remove-background": "Remove the background",
  };
  // Outpaint: the original shown inside the new frame, so you see how much is added.
  const frame = mode === "outpaint" && plan ? plan : null;

  return (
    <div className="space-y-6">
      {images.length > 1 && (
        <div className="flex gap-2">
          {images.map((a, i) => (
            <Link
              key={a.id}
              href={`?asset=${a.id}`}
              className={`overflow-hidden rounded-control border-2 transition-opacity duration-(--dur-fast) ${a.id === current.id ? "border-accent shadow-glow" : "border-line opacity-60 hover:opacity-100"}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={thumb(a)} alt={`Image ${i + 1}`} className="h-16 w-16 object-cover" />
            </Link>
          ))}
        </div>
      )}

      <Tabs label="Edit mode" value={mode} onChange={setMode} items={MODES.map((m) => ({ value: m.id, label: m.label, icon: m.icon }))} />

      <div className="bg-dots flex justify-center rounded-panel border border-line bg-surface-1/60 p-4">
        <div
          className={frame ? "flex items-center justify-center rounded-card border border-dashed border-accent/50 bg-accent-soft" : "relative w-fit max-w-full"}
          style={frame ? { aspectRatio: `${frame.width} / ${frame.height}`, width: `min(100%, calc(65vh * ${frame.width / frame.height}))` } : undefined}
        >
          <div className="relative" style={frame ? { width: `${(frame.innerWidth / frame.width) * 100}%` } : undefined}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              ref={img}
              src={shown}
              alt="Image to edit"
              className={`block rounded-card shadow-card select-none ${frame ? "w-full" : "max-h-[65vh] max-w-full"}`}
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
                className="absolute inset-0 h-full w-full cursor-crosshair touch-none rounded-card"
              />
            )}
          </div>
        </div>
      </div>

      {mode === "inpaint" && (
        <div className="flex flex-wrap items-end gap-4">
          {inpaintModels.length > 0 &&
            modelSelect(
              inpaintModels.map((m) => ({ id: m.id, label: `${m.name} (${size ? megapixelPrice(m, size.w, size.h) : "…"})` })),
              inpaintId,
              setInpaintId,
            )}
          <Field label="Brush" className="w-44 pb-3">
            <Slider min={8} max={160} value={brush} onChange={(e) => setBrush(Number(e.target.value))} />
          </Field>
          <ButtonGroup>
            <button
              type="button"
              onClick={() => setStrokes((s) => s.slice(0, -1))}
              disabled={!strokes.length}
              aria-label="Undo"
              data-tip="Undo"
              className={iconButtonClass({ variant: "ghost", size: "sm" })}
            >
              <Icon name="undo" className="size-3.5 shrink-0" />
            </button>
            <IconButton icon="x" label="Clear" variant="ghost" size="sm" onClick={() => setStrokes([])} disabled={!strokes.length} />
          </ButtonGroup>
          <span className="pb-2 text-caption text-ink-faint">Paint over what should change. Everything else stays as it is.</span>
          {!inpaintModels.length && needsKey("Inpainting", "fal or Replicate")}
        </div>
      )}

      {mode === "revise" && (
        <div className="flex flex-wrap items-end gap-4">
          {modelSelect(
            reviseModels.map((m) => ({ id: m.id, label: `${m.name} (${m.price})` })),
            reviseId,
            setReviseId,
          )}
          {!reviseModels.length && needsKey("Revising", "fal")}
        </div>
      )}

      {mode === "outpaint" && (
        <div className="flex flex-wrap items-end gap-4">
          <Field label="New shape" className="min-w-48">
            <Select value={shape} onChange={(e) => setShape(e.target.value as OutpaintShape)}>
              {Object.entries(OUTPAINT_SHAPES).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          {inpaintModels.length > 0 &&
            modelSelect(
              inpaintModels.map((m) => ({ id: m.id, label: `${m.name} (${plan ? megapixelPrice(m, plan.width, plan.height) : "…"})` })),
              inpaintId,
              setInpaintId,
            )}
          {plan ? (
            <span className="pb-2 text-caption text-ink-faint">
              <span className="font-mono tabular-nums text-ink-muted">
                {size?.w}×{size?.h} → {plan.width}×{plan.height}
              </span>
              . The dashed frame shows the new edges.
            </span>
          ) : (
            size && <span className="pb-2 text-caption text-warning">The image already has this shape. Pick another, or Zoom out.</span>
          )}
          {!inpaintModels.length && needsKey("Extending", "fal or Replicate")}
        </div>
      )}

      {mode === "faceswap" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-4">
            {faceSwapModels.length > 0 &&
              modelSelect(
                faceSwapModels.map((m) => ({ id: m.id, label: `${m.name} (${m.price})` })),
                faceModelId,
                setFaceModelId,
              )}
            <label
              data-tip={uploading ? "Uploading…" : "Upload a face photo"}
              aria-busy={uploading || undefined}
              className={`${iconButtonClass()} cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent`}
            >
              {uploading ? <Spinner className="size-[18px]" /> : <Icon name="upload" className="size-[18px]" />}
              <span className="sr-only">{uploading ? "Uploading…" : "Upload a face photo"}</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                disabled={uploading}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void uploadFace(f);
                }}
              />
            </label>
            {!faceSwapModels.length && needsKey("Face swap", "fal")}
          </div>
          <p className="text-caption text-ink-muted">Pick the face to put on this image. A clear, front-facing photo works best.</p>
          {faces.length === 0 ? (
            <p className="text-caption text-ink-faint">No other images yet. Upload a face photo.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {faces.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setFaceId(a.id)}
                  aria-pressed={faceId === a.id}
                  title="Use this face"
                  className={`overflow-hidden rounded-control border-2 transition-opacity duration-(--dur-fast) ${faceId === a.id ? "border-accent shadow-glow" : "border-transparent opacity-70 hover:opacity-100"}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={thumb(a)} alt="Face to use" className="h-16 w-16 object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {(mode === "upscale" || mode === "remove-background") && (
        <p className="text-body text-ink-muted">
          {mode === "upscale"
            ? `Makes the image larger and sharper${upscaleModels[0] ? ` with ${upscaleModels[0].name}` : ""}.`
            : `Cuts out the subject and makes the background transparent${removeBackgroundModels[0] ? ` with ${removeBackgroundModels[0].name}` : ""}.`}{" "}
          {!modelId && needsKey(mode === "upscale" ? "Upscaling" : "Removing the background", "fal")}
        </p>
      )}

      <Card surface="glass" className="space-y-3">
        {mode !== "upscale" && mode !== "remove-background" && (
          <Field
            label={
              mode === "inpaint"
              ? "What should be in the painted area?"
              : mode === "outpaint"
                ? "What should the new area show? (optional)"
                : mode === "faceswap"
                  ? "Anything else to keep in mind? (optional)"
                  : "What should change?"
            }
          >
            <Textarea
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              rows={mode === "revise" || mode === "inpaint" ? 3 : 2}
              maxLength={2000}
              placeholder={
                mode === "inpaint"
                  ? "A red vintage bicycle leaning on the wall"
                  : mode === "outpaint"
                    ? "More of the beach and sky. Leave empty to continue the picture naturally."
                    : mode === "faceswap"
                      ? "Keep the smile"
                      : "Make it evening with warm street lights, keep everything else the same"
              }
            />
          </Field>
        )}
        <div className="flex flex-wrap items-center justify-end gap-3">
          {mode === "inpaint" && !strokes.length && <span className="text-caption text-ink-faint">Paint an area first.</span>}
          {mode === "faceswap" && !faceId && <span className="text-caption text-ink-faint">Pick a face first.</span>}
          {price && <span className="font-mono text-body tabular-nums text-ink-soft">≈ {price}</span>}
          <IconButton
            icon="sparkles"
            label={busy ? "Starting…" : `${buttonLabel[mode]}${price ? ` (≈ ${price})` : ""}`}
            variant="flare"
            size="lg"
            tip="end"
            onClick={apply}
            disabled={busy || !ready}
            busy={busy}
          />
        </div>
        {error && (
          <p role="alert" className="text-caption text-danger">
            {error}
          </p>
        )}
      </Card>

      <Section title="Versions made from this image">
        {items.length === 0 ? (
          <EmptyState icon="image" title="None yet." className="py-8" />
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((g) => (
              <GenerationCard key={g.id} g={g} />
            ))}
          </ul>
        )}
      </Section>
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
