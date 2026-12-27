"use client";

import type { ReactNode } from "react";
import { IconButton, Select, Textarea, cn } from "@/components/ui";
import { DESIGN_SIZES, type Canvas, type Fill, type Layer } from "@/lib/design-doc";

// The design editor's right column: the selected layer's settings, or the canvas's when none is.

const FIELD =
  "h-8 w-full min-w-0 rounded-control border border-line-strong bg-surface-2/80 px-2 text-caption text-ink outline-none transition-colors focus:border-line-focus [&::-webkit-inner-spin-button]:appearance-none";

/** A change to the design: `key` groups quick changes to the same setting into one undo step. */
export type Change = (update: (d: Canvas) => Canvas, key: string) => void;

type Border = { width: number; color: string; style: "solid" | "dashed" | "dotted" };
type Shadow = { x: number; y: number; blur: number; spread: number; color: string };

export function Group({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="space-y-2 border-b border-line px-3 py-3 last:border-b-0">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-micro font-medium tracking-wider text-ink-faint uppercase">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function Row({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn("flex min-w-0 flex-col gap-1", className)}>
      <span className="text-micro text-ink-muted">{label}</span>
      {children}
    </label>
  );
}

function Num({ label, value, onChange, step = 1, min, max, className }: { label: string; value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; className?: string }) {
  return (
    <Row label={label} className={className}>
      <input
        type="number"
        className={cn(FIELD, "font-mono tabular-nums")}
        value={Number.isFinite(value) ? Number(value.toFixed(2)) : 0}
        step={step}
        min={min}
        max={max}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (e.target.value !== "" && Number.isFinite(v)) onChange(min !== undefined && v < min ? min : max !== undefined && v > max ? max : v);
        }}
      />
    </Row>
  );
}

/** Hex colour: a picker for the colour, and the text for exact values (with alpha, #rrggbbaa). */
function ColorInput({ label, value, onChange, className }: { label: string; value: string; onChange: (v: string) => void; className?: string }) {
  const six = /^#[0-9a-f]{3}$/i.test(value) ? `#${[...value.slice(1)].map((c) => c + c).join("")}` : value.slice(0, 7);
  return (
    <Row label={label} className={className}>
      <div className="flex items-center gap-1.5">
        <input
          type="color"
          aria-label={`${label}: pick`}
          value={six}
          onChange={(e) => onChange(e.target.value + (value.length === 9 ? value.slice(7) : ""))}
          className="size-8 shrink-0 cursor-pointer rounded-control border border-line-strong bg-transparent p-0.5"
        />
        <input
          className={cn(FIELD, "font-mono")}
          defaultValue={value}
          key={value}
          aria-label={`${label}: hex`}
          onBlur={(e) => {
            const v = e.target.value.trim();
            if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) onChange(v);
            else e.target.value = value;
          }}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        />
      </div>
    </Row>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-caption text-ink-muted">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-4 accent-(--color-accent)" />
      {label}
    </label>
  );
}

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  return (
    <Row label={label}>
      <Select value={value} onChange={(e) => onChange(e.target.value as T)} className="h-8 text-caption">
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </Select>
    </Row>
  );
}

/** None, one colour, or a two-colour gradient (gradients with more stops keep them; the first and last are edited). */
function FillInput({ label, value, onChange, allowNone = true }: { label: string; value: Fill | undefined; onChange: (v: Fill | undefined) => void; allowNone?: boolean }) {
  const kind = value === undefined ? "none" : typeof value === "string" ? "color" : value.type;
  const first = value === undefined ? "#1d2a4d" : typeof value === "string" ? value : value.stops[0].color;
  const last = typeof value === "object" ? value.stops[value.stops.length - 1].color : "#5ff2ff";
  const setKind = (k: string) => {
    if (k === "none") onChange(undefined);
    else if (k === "color") onChange(first);
    else onChange({ type: k as "linear" | "radial", angle: typeof value === "object" ? value.angle : 180, stops: typeof value === "object" ? value.stops : [{ color: first, at: 0 }, { color: last, at: 1 }] });
  };
  const setStop = (end: "first" | "last", c: string) => {
    if (typeof value !== "object") return onChange(c);
    const stops = value.stops.map((s, i) => ((end === "first" && i === 0) || (end === "last" && i === value.stops.length - 1) ? { ...s, color: c } : s));
    onChange({ ...value, stops });
  };
  const kinds = [...(allowNone ? [["none", "None"] as const] : []), ["color", "Colour"] as const, ["linear", "Linear gradient"] as const, ["radial", "Radial gradient"] as const];
  return (
    <div className="space-y-2">
      <Choice label={label} value={kind} options={kinds} onChange={setKind} />
      {kind === "color" && <ColorInput label="Colour" value={first} onChange={(c) => onChange(c)} />}
      {typeof value === "object" && (
        <div className="grid grid-cols-2 gap-2">
          <ColorInput label={value.type === "radial" ? "Middle" : "From"} value={first} onChange={(c) => setStop("first", c)} className="col-span-2" />
          <ColorInput label={value.type === "radial" ? "Edge" : "To"} value={last} onChange={(c) => setStop("last", c)} className="col-span-2" />
          {value.type === "linear" && <Num label="Angle (°)" value={value.angle} step={15} onChange={(angle) => onChange({ ...value, angle })} />}
        </div>
      )}
    </div>
  );
}

function BorderInput({ value, onChange }: { value: Border | undefined; onChange: (v: Border | undefined) => void }) {
  const on = Boolean(value && value.width > 0);
  return (
    <div className="space-y-2">
      <Toggle label="Border" checked={on} onChange={(v) => onChange(v ? { color: "#ffffff", style: "solid", ...value, width: value?.width || 4 } : undefined)} />
      {on && value && (
        <div className="grid grid-cols-2 gap-2">
          <Num label="Width" value={value.width} min={0} max={200} onChange={(width) => onChange({ ...value, width })} />
          <Choice label="Style" value={value.style} options={[["solid", "Solid"], ["dashed", "Dashed"], ["dotted", "Dotted"]] as const} onChange={(style) => onChange({ ...value, style })} />
          <ColorInput label="Colour" value={value.color} onChange={(color) => onChange({ ...value, color })} className="col-span-2" />
        </div>
      )}
    </div>
  );
}

function ShadowInput({ value, onChange }: { value: Shadow | undefined; onChange: (v: Shadow | undefined) => void }) {
  return (
    <div className="space-y-2">
      <Toggle label="Shadow" checked={Boolean(value)} onChange={(v) => onChange(v ? { x: 0, y: 12, blur: 30, spread: 0, color: "#00000059" } : undefined)} />
      {value && (
        <div className="grid grid-cols-2 gap-2">
          <Num label="Across" value={value.x} min={-500} max={500} onChange={(x) => onChange({ ...value, x })} />
          <Num label="Down" value={value.y} min={-500} max={500} onChange={(y) => onChange({ ...value, y })} />
          <Num label="Blur" value={value.blur} min={0} max={500} onChange={(blur) => onChange({ ...value, blur })} />
          <Num label="Spread" value={value.spread} min={-200} max={200} onChange={(spread) => onChange({ ...value, spread })} />
          <ColorInput label="Colour (with alpha)" value={value.color} onChange={(color) => onChange({ ...value, color })} className="col-span-2" />
        </div>
      )}
    </div>
  );
}

const FONT_WEIGHTS = [
  ["300", "Light"],
  ["400", "Regular"],
  ["500", "Medium"],
  ["600", "Semibold"],
  ["700", "Bold"],
  ["800", "Extra bold"],
  ["900", "Black"],
] as const;

const first = (r: number | [number, number, number, number]) => (Array.isArray(r) ? r[0] : r);

/** Settings for the selected layer. */
export function LayerPanel({ layer, change, onPickImage }: { layer: Layer; change: Change; onPickImage: () => void }) {
  const set = (field: string, patch: Record<string, unknown>) =>
    change((d) => ({ ...d, layers: d.layers.map((l) => (l.id === layer.id ? ({ ...l, ...patch } as Layer) : l)) }), `${layer.id}:${field}`);

  return (
    <div>
      <Group title="Layer">
        <Row label="Name">
          <input className={FIELD} value={layer.name ?? ""} placeholder={layer.type} maxLength={80} onChange={(e) => set("name", { name: e.target.value || undefined })} />
        </Row>
        {layer.type === "line" ? (
          <div className="grid grid-cols-2 gap-2">
            <Num label="Start x" value={layer.x1} onChange={(x1) => set("x1", { x1 })} />
            <Num label="Start y" value={layer.y1} onChange={(y1) => set("y1", { y1 })} />
            <Num label="End x" value={layer.x2} onChange={(x2) => set("x2", { x2 })} />
            <Num label="End y" value={layer.y2} onChange={(y2) => set("y2", { y2 })} />
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <Num label="X" value={layer.x} onChange={(x) => set("x", { x })} />
            <Num label="Y" value={layer.y} onChange={(y) => set("y", { y })} />
            <Num label="Width" value={layer.w} min={0} onChange={(w) => set("w", { w })} />
            {layer.type === "text" ? (
              <Num label="Height (0 = fit)" value={layer.h ?? 0} min={0} onChange={(h) => set("h", { h: h > 0 ? h : undefined })} />
            ) : (
              <Num label="Height" value={layer.h} min={0} onChange={(h) => set("h", { h })} />
            )}
          </div>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Num label="Rotation (°)" value={layer.rotation} min={-360} max={360} onChange={(rotation) => set("rotation", { rotation })} />
          <Num label="Opacity (%)" value={Math.round(layer.opacity * 100)} min={0} max={100} step={5} onChange={(o) => set("opacity", { opacity: o / 100 })} />
        </div>
      </Group>

      {layer.type === "text" && (
        <>
          <Group title="Text">
            <Textarea value={layer.text} rows={3} maxLength={5000} onChange={(e) => set("text", { text: e.target.value })} aria-label="Text" className="text-caption" />
            <div className="grid grid-cols-2 gap-2">
              <Choice label="Font" value={layer.font} options={[["sans", "Sans"], ["serif", "Serif"], ["mono", "Mono"]] as const} onChange={(font) => set("font", { font })} />
              <Num label="Size" value={layer.size} min={4} max={1000} onChange={(size) => set("size", { size })} />
              <Choice label="Weight" value={String(Math.round(layer.weight / 100) * 100) as (typeof FONT_WEIGHTS)[number][0]} options={FONT_WEIGHTS} onChange={(w) => set("weight", { weight: Number(w) })} />
              <Choice label="Align" value={layer.align} options={[["left", "Left"], ["center", "Centre"], ["right", "Right"]] as const} onChange={(align) => set("align", { align })} />
              <Num label="Line height" value={layer.lineHeight} step={0.05} min={0.5} max={4} onChange={(lineHeight) => set("lineHeight", { lineHeight })} />
              <Num label="Letter spacing" value={layer.letterSpacing} min={-50} max={200} onChange={(letterSpacing) => set("letterSpacing", { letterSpacing })} />
              {layer.h !== undefined && (
                <Choice label="Vertical" value={layer.valign} options={[["top", "Top"], ["middle", "Middle"], ["bottom", "Bottom"]] as const} onChange={(valign) => set("valign", { valign })} />
              )}
            </div>
            <ColorInput label="Colour" value={layer.color} onChange={(color) => set("color", { color })} />
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              <Toggle label="Italic" checked={layer.italic} onChange={(italic) => set("italic", { italic })} />
              <Toggle label="Capitals" checked={layer.uppercase} onChange={(uppercase) => set("uppercase", { uppercase })} />
            </div>
            <Toggle label="Outline the letters" checked={Boolean(layer.stroke)} onChange={(v) => set("stroke", { stroke: v ? { width: 4, color: "#1d2a4d" } : undefined })} />
            {layer.stroke && (
              <div className="grid grid-cols-2 gap-2">
                <Num label="Outline width" value={layer.stroke.width} min={0} max={50} onChange={(width) => set("stroke", { stroke: { ...layer.stroke!, width } })} />
                <ColorInput label="Outline colour" value={layer.stroke.color} onChange={(color) => set("stroke", { stroke: { ...layer.stroke!, color } })} className="col-span-2" />
              </div>
            )}
          </Group>
          <Group title="Box">
            <Toggle label="Fit the box to the words" checked={layer.fit === "content"} onChange={(v) => set("fit", { fit: v ? "content" : "box" })} />
            <FillInput label="Background" value={layer.background} onChange={(background) => set("background", { background })} />
            <div className="grid grid-cols-2 gap-2">
              <Num label="Padding ↕" value={Array.isArray(layer.padding) ? layer.padding[0] : layer.padding} min={0} max={500} onChange={(v) => set("padding", { padding: [v, Array.isArray(layer.padding) ? layer.padding[1] : layer.padding] })} />
              <Num label="Padding ↔" value={Array.isArray(layer.padding) ? layer.padding[1] : layer.padding} min={0} max={500} onChange={(v) => set("padding", { padding: [Array.isArray(layer.padding) ? layer.padding[0] : layer.padding, v] })} />
              <Num label="Corner radius" value={first(layer.radius)} min={0} onChange={(radius) => set("radius", { radius })} />
            </div>
            <BorderInput value={layer.border} onChange={(border) => set("border", { border })} />
          </Group>
        </>
      )}

      {(layer.type === "rect" || layer.type === "ellipse" || layer.type === "polygon") && (
        <Group title="Shape">
          {layer.type === "polygon" && (
            <div className="grid grid-cols-2 gap-2">
              <Num label={layer.star ? "Points" : "Sides"} value={layer.sides} min={3} max={24} onChange={(sides) => set("sides", { sides: Math.round(sides) })} />
              {layer.star && <Num label="Inner (%)" value={Math.round(layer.innerRatio * 100)} min={10} max={95} step={5} onChange={(v) => set("innerRatio", { innerRatio: v / 100 })} />}
              <div className="col-span-2">
                <Toggle label="Star" checked={layer.star} onChange={(star) => set("star", { star })} />
              </div>
            </div>
          )}
          {layer.type === "rect" && <Num label="Corner radius" value={first(layer.radius)} min={0} onChange={(radius) => set("radius", { radius })} />}
          <FillInput label="Fill" value={layer.fill} onChange={(fill) => set("fill", { fill })} />
          <BorderInput value={layer.border} onChange={(border) => set("border", { border })} />
        </Group>
      )}

      {layer.type === "line" && (
        <Group title="Line">
          <div className="grid grid-cols-2 gap-2">
            <Num label="Width" value={layer.width} min={0.5} max={200} onChange={(width) => set("width", { width })} />
            <Choice label="Style" value={layer.style} options={[["solid", "Solid"], ["dashed", "Dashed"], ["dotted", "Dotted"]] as const} onChange={(style) => set("style", { style })} />
            <Choice label="Ends" value={layer.cap} options={[["round", "Round"], ["butt", "Flat"], ["square", "Square"]] as const} onChange={(cap) => set("cap", { cap })} />
          </div>
          <ColorInput label="Colour" value={layer.color} onChange={(color) => set("color", { color })} />
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            <Toggle label="Arrow at start" checked={layer.arrowStart} onChange={(arrowStart) => set("arrowStart", { arrowStart })} />
            <Toggle label="Arrow at end" checked={layer.arrowEnd} onChange={(arrowEnd) => set("arrowEnd", { arrowEnd })} />
          </div>
        </Group>
      )}

      {layer.type === "image" && (
        <Group title="Image" action={<IconButton icon="replace" label="Replace the image" size="sm" variant="ghost" tip="end" onClick={onPickImage} />}>
          <div className="grid grid-cols-2 gap-2">
            <Choice label="Fit" value={layer.fit} options={[["cover", "Fill the box"], ["contain", "Show it all"], ["fill", "Stretch"]] as const} onChange={(fit) => set("fit", { fit })} />
            <Num label="Corner radius" value={first(layer.radius)} min={0} onChange={(radius) => set("radius", { radius })} />
            {layer.fit === "cover" && (
              <>
                <Num label="Focus across (%)" value={Math.round(layer.focusX * 100)} min={0} max={100} step={5} onChange={(v) => set("focusX", { focusX: v / 100 })} />
                <Num label="Focus down (%)" value={Math.round(layer.focusY * 100)} min={0} max={100} step={5} onChange={(v) => set("focusY", { focusY: v / 100 })} />
              </>
            )}
          </div>
          <Toggle label="Mirror" checked={layer.flipX} onChange={(flipX) => set("flipX", { flipX })} />
          <BorderInput value={layer.border} onChange={(border) => set("border", { border })} />
        </Group>
      )}

      <Group title="Shadow">
        <ShadowInput value={layer.shadow} onChange={(shadow) => set("shadow", { shadow })} />
      </Group>
    </div>
  );
}

/** Settings for the canvas, shown when no layer is selected. */
export function CanvasPanel({ doc, change, pageLabel }: { doc: Canvas; change: Change; pageLabel?: string }) {
  const preset = Object.entries(DESIGN_SIZES).find(([, s]) => s.width === doc.width && s.height === doc.height)?.[0] ?? "custom";
  const sizes = [...Object.entries(DESIGN_SIZES).map(([k, s]) => [k, `${s.label} · ${s.width}×${s.height}`] as const), ["custom", "Custom"] as const];
  return (
    <div>
      <Group title="Canvas">
        <Choice
          label="Size"
          value={preset}
          options={sizes}
          onChange={(k) => {
            const s = DESIGN_SIZES[k as keyof typeof DESIGN_SIZES];
            if (s) change((d) => ({ ...d, width: s.width, height: s.height }), "size");
          }}
        />
        <div className="grid grid-cols-2 gap-2">
          <Num label="Width" value={doc.width} min={16} max={4096} onChange={(width) => change((d) => ({ ...d, width: Math.round(width) }), "width")} />
          <Num label="Height" value={doc.height} min={16} max={4096} onChange={(height) => change((d) => ({ ...d, height: Math.round(height) }), "height")} />
        </div>
      </Group>
      <Group title={pageLabel ? `${pageLabel} background` : "Background"}>
        <FillInput label="Fill (none = see-through PNG)" value={doc.background} onChange={(background) => change((d) => ({ ...d, background }), "background")} />
      </Group>
    </div>
  );
}
