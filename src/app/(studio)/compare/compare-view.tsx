"use client";

import { useMemo, useState, useSyncExternalStore, type CSSProperties, type PointerEvent } from "react";
import Link from "next/link";
import { Chip, IconButton, Slider, SubTabs } from "@/components/ui";

export type CompareItem = { key: string; type: "image" | "video"; generationId: string | null; url: string; width: number; height: number; group: string; name: string };

const ALL = "__all";
const PHONE = "(max-width: 639px)";
const subscribePhone = (cb: () => void) => {
  const m = window.matchMedia(PHONE);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};

/** The loupe: the same spot of each image, magnified (sizes in %, so it works at any layout). */
function loupeStyle(url: string, zoom: number, p: { x: number; y: number }): CSSProperties {
  const at = (v: number) => `${((v * zoom - 0.5) / (zoom - 1)) * 100}%`;
  return { backgroundImage: `url(${url})`, backgroundSize: `${zoom * 100}% ${zoom * 100}%`, backgroundPosition: `${at(p.x)} ${at(p.y)}`, backgroundRepeat: "no-repeat" };
}

/**
 * Pick a group and the images to show; they sit side by side at the same height. With the loupe
 * on, pointing at one image magnifies the same spot in all of them.
 */
export function CompareView({ items, onRemove, onClear }: { items: CompareItem[]; onRemove?: (key: string) => void; onClear?: () => void }) {
  const groups = useMemo(() => [...new Set(items.map((i) => i.group))].filter(Boolean), [items]);
  const names = useMemo(() => [...new Set(items.map((i) => i.name))], [items]);
  const [group, setGroup] = useState(groups[0] ?? ALL);
  // Names turned off (so anything added later shows).
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [height, setHeight] = useState(560);
  const [loupe, setLoupe] = useState(false);
  const [zoom, setZoom] = useState(2.5);
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null);
  // Phones: a grid that fits the screen (1-3 columns) instead of a row at a set height.
  const phone = useSyncExternalStore(subscribePhone, () => window.matchMedia(PHONE).matches, () => false);
  const [cols, setCols] = useState(2);

  const shown = items.filter((i) => (group === ALL || !groups.includes(group) || i.group === group || !i.group) && !hidden.has(i.name));
  const toggle = (name: string) =>
    setHidden((p) => {
      const next = new Set(p);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  const track = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setPoint({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {groups.length > 1 && (
          <SubTabs label="Group" value={group} onChange={setGroup} items={[...groups.map((g) => ({ value: g, label: g })), { value: ALL, label: "All" }]} />
        )}
        <div className="-mx-1 flex w-full items-center gap-1.5 overflow-x-auto px-1 pb-1 sm:mx-0 sm:w-auto sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
          {names.map((n) => (
            <Chip key={n} selected={!hidden.has(n)} onClick={() => toggle(n)} className="shrink-0">
              {n}
            </Chip>
          ))}
        </div>
        <span className="flex-1" />
        {phone ? (
          <SubTabs label="Columns" value={String(cols)} onChange={(v) => setCols(Number(v))} items={["1", "2", "3"].map((v) => ({ value: v, label: `${v} col` }))} />
        ) : (
          <label className="flex items-center gap-2 text-caption text-ink-muted">
            Size
            <Slider min={240} max={1100} step={20} value={height} onChange={(e) => setHeight(Number(e.target.value))} className="w-32" aria-label="Image size" />
          </label>
        )}
        {onClear && <IconButton icon="trash" label="Empty the compare list" variant="glass" tip="end" onClick={onClear} />}
        <IconButton icon="zoomIn" label={loupe ? "Turn the loupe off" : "Loupe: point at (or drag on) one image to magnify the same spot in all"} variant={loupe ? "primary" : "glass"} tip="end" onClick={() => setLoupe((v) => !v)} />
        {loupe && (
          <label className="flex items-center gap-2 text-caption text-ink-muted">
            {zoom.toFixed(1)}×
            <Slider min={1.5} max={6} step={0.5} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} className="w-24" aria-label="Loupe zoom" />
          </label>
        )}
      </div>

      {shown.length === 0 ? (
        <p className="text-body text-ink-muted">Pick at least one to compare.</p>
      ) : (
        <ul
          className={phone ? "grid gap-2" : "flex gap-3 overflow-x-auto pb-2"}
          style={phone ? { gridTemplateColumns: `repeat(${Math.min(cols, shown.length)}, minmax(0, 1fr))` } : undefined}
        >
          {shown.map((i) => {
            const w = Math.round((height * i.width) / i.height);
            return (
              <li key={i.key} className={phone ? "min-w-0 space-y-1" : "shrink-0 space-y-1.5"} style={phone ? undefined : { width: w }}>
                <div
                  className="relative overflow-hidden rounded-control bg-surface-2"
                  style={{
                    ...(phone ? { aspectRatio: `${i.width} / ${i.height}` } : { width: w, height }),
                    cursor: loupe ? "crosshair" : undefined,
                    // Touch: drag on an image to move the loupe instead of scrolling the page.
                    touchAction: loupe ? "none" : undefined,
                  }}
                  onPointerDown={loupe ? track : undefined}
                  onPointerMove={loupe ? track : undefined}
                  onPointerLeave={() => setPoint(null)}
                  onPointerUp={(e) => e.pointerType !== "mouse" && setPoint(null)}
                >
                  {i.type === "video" ? (
                    <video src={i.url} className="size-full object-cover" muted loop playsInline autoPlay controls={!loupe} />
                  ) : (
                    <>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={i.url} alt={[i.group, i.name].filter(Boolean).join(" · ")} className="size-full object-cover" draggable={false} />
                      {loupe && point && <div className="pointer-events-none absolute inset-0" style={loupeStyle(i.url, zoom, point)} />}
                    </>
                  )}
                  {onRemove && (
                    <IconButton
                      icon="x"
                      label="Remove from compare"
                      size="sm"
                      variant="glass"
                      tip="bottom"
                      className="absolute top-1.5 right-1.5"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => onRemove(i.key)}
                    />
                  )}
                </div>
                <p className="flex items-baseline justify-between gap-2 px-0.5 text-caption">
                  <span className="truncate font-medium text-ink">{i.name}</span>
                  {i.generationId && (
                    <Link href={`/library/${i.generationId}`} className="shrink-0 text-ink-faint hover:text-ink-soft">
                      Open
                    </Link>
                  )}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
