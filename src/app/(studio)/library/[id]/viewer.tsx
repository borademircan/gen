"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { AssetView } from "@/lib/generations";
import { ButtonGroup, Icon, IconButton, IconLink, iconButtonClass } from "@/components/ui";
import { AssetPreview } from "../../generation-card";
import { PanoramaViewer } from "@/components/panorama-viewer";

/**
 * The generation detail page, shown as a fullscreen box over everything: the result on the
 * left, the details beside it. Escape or × closes it and goes back to where you came from.
 */
export function DetailModal({ stage, children }: { stage: ReactNode; children: ReactNode }) {
  const router = useRouter();
  const close = useCallback(() => {
    // Back to the page that opened it (keeps the library's scroll); straight to Home otherwise.
    // The Navigation API knows the previous entry of this tab; older browsers fall back to the referrer.
    const nav = (window as { navigation?: { currentEntry?: { index: number }; entries(): { url: string | null }[] } }).navigation;
    const i = nav?.currentEntry?.index ?? -1;
    const prev = nav && i > 0 ? nav.entries()[i - 1]?.url : document.referrer;
    const sameSite = Boolean(prev && prev.startsWith(window.location.origin));
    if (sameSite) router.back();
    else router.push("/");
  }, [router]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const inField = e.target instanceof Element && e.target.closest("input, textarea, select");
      if (e.key === "Escape" && !inField) close();
    };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [close]);

  return (
    <div role="dialog" aria-modal="true" aria-label="Generation details" className="bg-aurora fixed inset-0 z-[60] flex flex-col overflow-y-auto md:flex-row md:overflow-hidden">
      <div className="bg-dots relative flex min-h-[70vh] flex-1 flex-col md:min-h-0">{stage}</div>
      <aside className="w-full shrink-0 space-y-6 border-line bg-surface-1/80 p-6 pt-16 text-body text-ink-soft backdrop-blur-xl md:w-[25rem] md:overflow-y-auto md:border-l">{children}</aside>
      <IconButton icon="x" label="Close" data-tip="Close (Esc)" tip="bottom" onClick={close} className="fixed top-4 right-4 z-10" />
    </div>
  );
}

export type StageAsset = AssetView & { canStart: boolean };

/** The result area: one output at a time (thumbnails to switch), images zoomable. */
export function AssetStage({
  assets,
  alt,
  text,
  empty,
  panorama = false,
  downloadAllUrl,
}: {
  assets: StageAsset[];
  alt: string;
  /** Items with several files (a carousel's slides, takes of one prompt): every file in one zip. */
  downloadAllUrl?: string;
  text?: unknown;
  empty: ReactNode;
  /** 360° equirectangular images: shown in the 360° viewer, with a switch to the flat image. */
  panorama?: boolean;
}) {
  const [index, setIndex] = useState(0);
  const [look, setLook] = useState(true);
  const a = assets[Math.min(index, assets.length - 1)];
  if (!a) return <div className="flex flex-1 items-center justify-center p-6 text-body text-ink-muted">{empty}</div>;

  return (
    <>
      <div className="relative flex min-h-0 flex-1 items-center justify-center">
        {a.type === "image" && panorama && look ? (
          <PanoramaViewer key={a.id} src={a.url} className="absolute inset-0" />
        ) : a.type === "image" ? (
          <ZoomableImage key={a.id} src={a.url} alt={alt} width={a.width} height={a.height} />
        ) : (
          <div className="max-h-full w-full max-w-4xl overflow-auto p-6">
            <AssetPreview asset={a} alt={alt} controls text={text} />
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-line bg-surface-1/70 p-3 backdrop-blur-xl">
        {assets.length > 1 &&
          assets.map((x, i) => (
            <button
              key={x.id}
              type="button"
              onClick={() => setIndex(i)}
              aria-label={`Output ${i + 1}`}
              aria-current={i === index}
              className={`size-12 overflow-hidden rounded-control border-2 bg-surface-3 transition-opacity duration-(--dur-fast) ${i === index ? "border-accent shadow-glow" : "border-line opacity-60 hover:opacity-100"}`}
            >
              {x.type === "image" ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={x.url.startsWith("/media/") ? `${x.url}?w=800` : x.url} alt="" className="size-full object-cover" />
              ) : (
                <span className="font-mono text-caption tabular-nums text-ink-soft">{i + 1}</span>
              )}
            </button>
          ))}
        <span className="flex-1" />
        {panorama && a.type === "image" && (
          <IconButton icon={look ? "image" : "circle"} label={look ? "Show the flat image" : "Look around in 360°"} onClick={() => setLook((v) => !v)} />
        )}
        <a href={a.url.startsWith("/media/") ? `${a.url}?download=1` : a.url} download aria-label={assets.length > 1 ? `Download output ${index + 1}` : "Download"} data-tip={assets.length > 1 ? `Download output ${index + 1}` : "Download"} className={iconButtonClass()}>
          <Icon name="download" className="size-[18px]" />
        </a>
        {downloadAllUrl && (
          <a href={downloadAllUrl} download aria-label={`Download all (${assets.length})`} data-tip={`Download all (${assets.length})`} className={iconButtonClass()}>
            <Icon name="downloadAll" className="size-[18px]" />
          </a>
        )}
        {a.canStart && <IconLink href={`/video?start=${a.id}`} icon="video" label="Use as start frame" tip="end" />}
      </div>
    </>
  );
}

const MIN = 1;
const MAX = 8;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
type View = { s: number; x: number; y: number };
const FIT: View = { s: 1, x: 0, y: 0 };

/**
 * An image you can zoom (wheel, pinch, double-click, + / −) and pan (drag) once zoomed.
 * Zoom keeps the point under the cursor still; panning stops at the image's edges.
 */
function ZoomableImage({ src: original, alt, width, height }: { src: string; alt: string; width: number | null; height: number | null }) {
  const box = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const [t, setT] = useState<View>(FIT);

  // Loads in steps so something shows at once: the grid's 800px copy (usually already cached),
  // then a 1600px copy for the screen, then the original only when you zoom in. Each step is
  // swapped in once it has loaded. Needs the stored size so the box doesn't jump between steps.
  const steps = original.startsWith("/media/") && width && height ? [`${original}?w=800`, `${original}?w=1600`, original] : [original];
  const [shown, setShown] = useState(0);
  const want = t.s > 1.5 ? steps.length - 1 : Math.min(1, steps.length - 1);
  useEffect(() => {
    if (want <= shown) return;
    const pre = new Image();
    pre.onload = () => setShown((cur) => Math.max(cur, want));
    pre.src = steps[want];
    return () => {
      pre.onload = null;
    };
    // steps is derived from the props, which don't change for this key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want, shown]);
  const src = steps[shown];
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; s: number } | null>(null);

  /** Keeps the image covering the view: no panning past its edges. */
  const bound = useCallback((v: View): View => {
    const b = box.current?.getBoundingClientRect();
    const i = img.current;
    if (!b || !i) return v;
    const mx = Math.max(0, (i.offsetWidth * v.s - b.width) / 2);
    const my = Math.max(0, (i.offsetHeight * v.s - b.height) / 2);
    return { s: v.s, x: clamp(v.x, -mx, mx), y: clamp(v.y, -my, my) };
  }, []);

  /** New view after scaling by `factor` around a screen point (the view's centre if none). */
  const scaled = useCallback(
    (cur: View, factor: number, at?: { x: number; y: number }): View => {
      const b = box.current?.getBoundingClientRect();
      if (!b) return cur;
      const s = clamp(cur.s * factor, MIN, MAX);
      const px = (at?.x ?? b.left + b.width / 2) - (b.left + b.width / 2);
      const py = (at?.y ?? b.top + b.height / 2) - (b.top + b.height / 2);
      const k = s / cur.s;
      return bound({ s, x: px - (px - cur.x) * k, y: py - (py - cur.y) * k });
    },
    [bound],
  );

  // Wheel zoom needs a non-passive listener so the page doesn't scroll instead.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)); // ctrlKey: trackpad pinch
      setT((cur) => scaled(cur, factor, { x: e.clientX, y: e.clientY }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [scaled]);

  // Re-check the pan limits when the window size changes.
  useEffect(() => {
    const onResize = () => setT((cur) => bound(cur));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [bound]);

  function onPointerDown(e: React.PointerEvent) {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [p, q] = [...pointers.current.values()];
      pinch.current = { dist: Math.hypot(p.x - q.x, p.y - q.y), s: t.s };
    }
  }

  function onPointerMove(e: React.PointerEvent) {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2 && pinch.current) {
      const [p, q] = [...pointers.current.values()];
      const target = (pinch.current.s * Math.hypot(p.x - q.x, p.y - q.y)) / pinch.current.dist;
      setT((cur) => scaled(cur, target / cur.s, { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }));
      return;
    }
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    setT((cur) => (cur.s > 1 ? bound({ s: cur.s, x: cur.x + dx, y: cur.y + dy }) : cur));
  }

  function onPointerUp(e: React.PointerEvent) {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  }

  const zoomed = t.s > 1.001;
  return (
    <div className="absolute inset-0">
      <div
        ref={box}
        data-testid="zoom-stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={(e) => setT((cur) => (cur.s > 1.001 ? FIT : scaled(cur, 2.5 / cur.s, { x: e.clientX, y: e.clientY })))}
        className={`flex size-full touch-none items-center justify-center overflow-hidden p-4 select-none ${zoomed ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          ref={img}
          src={src}
          alt={alt}
          width={width ?? undefined}
          height={height ?? undefined}
          draggable={false}
          style={{ transform: `translate(${t.x}px, ${t.y}px) scale(${t.s})` }}
          className="max-h-full max-w-full object-contain will-change-transform"
        />
      </div>
      <ButtonGroup className="absolute bottom-4 left-1/2 -translate-x-1/2">
        <IconButton icon="zoomOut" label="Zoom out" variant="ghost" size="sm" onClick={() => setT((cur) => scaled(cur, 1 / 1.5))} disabled={!zoomed} />
        <button
          type="button"
          onClick={() => setT(FIT)}
          aria-label="Fit to screen"
          data-tip="Fit to screen"
          className="h-7 min-w-14 rounded-full px-2 font-mono text-caption tabular-nums text-ink-soft transition-colors hover:bg-white/8 hover:text-ink"
        >
          {Math.round(t.s * 100)}%
        </button>
        <IconButton icon="zoomIn" label="Zoom in" variant="ghost" size="sm" onClick={() => setT((cur) => scaled(cur, 1.5))} disabled={t.s >= MAX} />
      </ButtonGroup>
    </div>
  );
}
