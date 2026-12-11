import type { HTMLAttributes, ReactNode } from "react";
import { ChatToggle } from "../chat-toggle";
import { DeltaBadge, type Tone } from "./chip";
import { cn } from "./cn";
import { Icon, IconTile, type IconName } from "./icon";

export type Surface = "solid" | "glass" | "raised" | "sunken" | "outline";

const SURFACE: Record<Surface, string> = {
  solid: "bg-surface-2 border border-line shadow-card",
  glass: "glass-2",
  raised: "glass-3",
  sunken: "bg-surface-1 border border-line",
  outline: "border border-line-strong",
};

/** The basic rounded block. `surface` picks solid (default), glass, raised (floating), sunken or outline. */
export function Card({
  surface = "solid",
  pad = true,
  className,
  children,
  ...rest
}: { surface?: Surface; pad?: boolean } & HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("rounded-card", SURFACE[surface], pad && "p-(--space-card)", className)} {...rest}>
      {children}
    </div>
  );
}

/** A card with a header row: a title (and optional subtitle) on the left, actions on the right. */
export function Panel({
  title,
  subtitle,
  actions,
  surface = "solid",
  className,
  bodyClassName,
  children,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  surface?: Surface;
  className?: string;
  bodyClassName?: string;
  children?: ReactNode;
}) {
  return (
    <section className={cn("rounded-card", SURFACE[surface], className)}>
      <header className="flex items-start justify-between gap-3 px-(--space-card) pt-(--space-card)">
        <div className="min-w-0">
          <h2 className="text-lead font-medium text-ink">{title}</h2>
          {subtitle && <p className="mt-0.5 text-caption text-ink-muted">{subtitle}</p>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
      </header>
      <div className={cn("p-(--space-card)", bodyClassName)}>{children}</div>
    </section>
  );
}

/** The top of every page: an eyebrow, a big title, a line of description, and actions. */
export function PageHeader({
  title,
  eyebrow,
  description,
  actions,
  icon,
  className,
}: {
  title: ReactNode;
  eyebrow?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** A core icon shown on its gradient tile beside the title (the brand's core icon kit). */
  icon?: IconName;
  className?: string;
}) {
  return (
    <header className={cn("mb-(--space-section) flex flex-wrap items-end justify-between gap-4", className)}>
      <div className="flex min-w-0 items-center gap-4">
        {icon && <IconTile icon={icon} size="md" className="hidden sm:inline-flex" />}
        <div className="min-w-0 space-y-1.5">
          {eyebrow && <p className="text-caption font-medium tracking-wide text-ink-muted">{eyebrow}</p>}
          <h1 className="text-headline font-semibold text-ink">{title}</h1>
          {description && <p className="max-w-2xl text-body text-ink-muted">{description}</p>}
        </div>
      </div>
      {actions && (
        <div className="flex shrink-0 items-center gap-2">
          {actions}
          <ChatToggle />
        </div>
      )}
    </header>
  );
}

/** A titled group of content inside a page ("Recently played", "Recent images"). */
export function Section({ title, actions, className, children }: { title: ReactNode; actions?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cn("space-y-4", className)}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-title font-medium text-ink">{title}</h2>
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

/** A dashboard number: label, big figure, change badge and a caption. */
export function StatTile({
  label,
  value,
  delta,
  invertDelta,
  caption,
  icon,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  delta?: number;
  invertDelta?: boolean;
  caption?: ReactNode;
  icon?: IconName;
  className?: string;
}) {
  return (
    <div className={cn("rounded-card border border-line bg-surface-2 p-(--space-card) shadow-card", className)}>
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-body text-ink-muted">
          {icon && <Icon name={icon} className="size-4" />}
          {label}
        </p>
        {delta !== undefined && <DeltaBadge value={delta} invert={invertDelta} />}
      </div>
      <p className="mt-4 font-mono text-display font-medium tabular-nums text-ink">{value}</p>
      {caption && <p className="mt-3 text-caption text-ink-muted">{caption}</p>}
    </div>
  );
}

/** A half-ring gauge (0–1), for a budget used or a share of a total. */
export function Gauge({ value, label, sublabel, className }: { value: number; label: ReactNode; sublabel?: ReactNode; className?: string }) {
  const v = Math.max(0, Math.min(1, value));
  const len = Math.PI * 80;
  const tone = v >= 0.9 ? "var(--color-danger)" : v >= 0.7 ? "var(--color-warning)" : "var(--color-success)";
  return (
    <div className={cn("relative mx-auto w-full max-w-[220px]", className)}>
      <svg viewBox="0 0 200 110" className="w-full" aria-hidden="true">
        <path d="M20 100a80 80 0 0 1 160 0" fill="none" stroke="rgb(255 255 255 / 0.1)" strokeWidth="12" strokeLinecap="round" />
        <path
          d="M20 100a80 80 0 0 1 160 0"
          fill="none"
          stroke={tone}
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={`${len * v} ${len}`}
          style={{ filter: `drop-shadow(0 0 6px ${tone})` }}
        />
      </svg>
      <div className="absolute inset-x-0 bottom-1 text-center">
        <p className="font-mono text-title font-medium tabular-nums text-ink">{label}</p>
        {sublabel && <p className="text-caption text-ink-muted">{sublabel}</p>}
      </div>
    </div>
  );
}

/** What a list shows when it has nothing in it yet. */
export function EmptyState({ icon = "sparkles", title, children, action, className }: { icon?: IconName; title: ReactNode; children?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center gap-3 rounded-card border border-dashed border-line-strong px-6 py-12 text-center", className)}>
      <span className="flex size-12 items-center justify-center rounded-full bg-accent-soft text-accent-strong">
        <Icon name={icon} className="size-5" />
      </span>
      <p className="text-lead font-medium text-ink">{title}</p>
      {children && <p className="max-w-sm text-body text-ink-muted">{children}</p>}
      {action}
    </div>
  );
}

const NOTICE: Record<Exclude<Tone, "neutral" | "accent">, { box: string; icon: IconName }> = {
  info: { box: "border-info/25 bg-info-soft text-info", icon: "info" },
  success: { box: "border-success/25 bg-success-soft text-success", icon: "check" },
  warning: { box: "border-warning/25 bg-warning-soft text-warning", icon: "warning" },
  danger: { box: "border-danger/25 bg-danger-soft text-danger", icon: "warning" },
};

/** An inline callout: a missing key, a failed job, a tip. Danger notices are announced (role alert). */
export function Notice({ tone = "info", title, className, children }: { tone?: keyof typeof NOTICE; title?: ReactNode; className?: string; children: ReactNode }) {
  const n = NOTICE[tone];
  return (
    <div role={tone === "danger" ? "alert" : undefined} className={cn("flex gap-3 rounded-control border p-3.5 text-body", n.box, className)}>
      <Icon name={n.icon} className="mt-0.5 size-4" />
      <div className="min-w-0 space-y-0.5">
        {title && <p className="font-medium">{title}</p>}
        <div className="text-ink-soft">{children}</div>
      </div>
    </div>
  );
}
