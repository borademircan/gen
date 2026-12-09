import type { CSSProperties, ReactNode } from "react";
import { cn } from "./cn";

// The canvas's node-graph look: glass node cards, coloured port dots and edges.
// The canvas page (React Flow) uses these for its nodes and handles.

/** One colour per data type a port carries. Same keys as the canvas's PortType. */
export const PORT_COLOR = {
  text: "var(--color-port-text)",
  image: "var(--color-port-image)",
  video: "var(--color-port-video)",
  audio: "var(--color-port-audio)",
  character: "var(--color-port-character)",
  lora: "var(--color-port-lora)",
  setting: "var(--color-port-setting)",
} as const;
export type PortKind = keyof typeof PORT_COLOR;

/** Edge stroke: faint white at rest, the accent when selected. */
export const EDGE_COLOR = { idle: "rgb(255 255 255 / 0.28)", active: "var(--color-accent-strong)" };

/** Inline style for a React Flow <Handle>: the port's colour, sized as a dot with a dark rim and glow. */
export function handleStyle(kind: PortKind, size = 10): CSSProperties {
  const c = PORT_COLOR[kind];
  return {
    background: c,
    width: size,
    height: size,
    border: "2px solid var(--color-surface-2)",
    boxShadow: `0 0 0 1px rgb(255 255 255 / 0.12), 0 0 8px ${c}`,
  };
}

/** Inputs inside a node: compact, and `nodrag` so typing doesn't move the node. */
export const nodeFieldClass =
  "nodrag w-full rounded-[10px] border border-line-strong bg-black/30 px-2.5 py-1.5 text-caption text-ink placeholder:text-ink-faint outline-none focus:border-line-focus";

/**
 * A node card. The title row has a coloured dot; `actions` go on the right of that row.
 * `running` adds the soft blue-gold glow of a working node.
 */
export function NodeCard({
  title,
  color = "var(--color-ink-muted)",
  actions,
  selected,
  running,
  width = 280,
  className,
  children,
}: {
  title: ReactNode;
  color?: string;
  actions?: ReactNode;
  selected?: boolean;
  running?: boolean;
  width?: number;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div style={{ width }} className={cn("relative isolate", className)}>
      {running && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-6 -z-10 rounded-[40px] opacity-80 blur-2xl"
          style={{ background: "radial-gradient(60% 50% at 80% 10%, rgb(96 165 250 / 0.45), transparent 70%), radial-gradient(50% 50% at 20% 0%, rgb(245 215 110 / 0.22), transparent 70%)" }}
        />
      )}
      <div
        className={cn(
          "rounded-card border bg-surface-2/90 shadow-float backdrop-blur-xl transition-[border-color,box-shadow] duration-(--dur-base)",
          selected ? "border-accent/60 shadow-glow" : "border-line-strong",
        )}
      >
        <div className="flex items-center gap-2 border-b border-line px-3.5 py-2.5">
          <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: color, boxShadow: `0 0 8px ${color}` }} />
          <p className="min-w-0 flex-1 truncate text-caption font-medium text-ink">{title}</p>
          {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
        </div>
        {children}
      </div>
    </div>
  );
}

/** A section inside a node: a slightly darker well that holds fields or a preview. */
export function NodeWell({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("m-2 rounded-[14px] border border-line bg-black/25 p-2.5", className)}>{children}</div>;
}

/**
 * A port row: the coloured dot on the card's edge and its label. `side` "in" puts it on the left,
 * "out" on the right. Pass a React Flow <Handle> as `handle` on the canvas; elsewhere a plain dot shows.
 */
export function Port({ kind, label, side = "in", handle, note }: { kind: PortKind; label: ReactNode; side?: "in" | "out"; handle?: ReactNode; note?: ReactNode }) {
  const c = PORT_COLOR[kind];
  return (
    <div className={cn("relative flex items-center gap-2 px-3.5 py-1 text-micro text-ink-muted", side === "out" && "justify-end")}>
      {handle ?? (
        <span
          aria-hidden="true"
          className={cn("absolute top-1/2 size-2.5 -translate-y-1/2 rounded-full", side === "in" ? "-left-[5px]" : "-right-[5px]")}
          style={{ background: c, boxShadow: `0 0 0 2px var(--color-surface-2), 0 0 8px ${c}` }}
        />
      )}
      <span>{label}</span>
      {note && <span className="text-ink-faint">{note}</span>}
    </div>
  );
}
