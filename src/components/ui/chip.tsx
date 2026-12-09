import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";
import { Icon, type IconName } from "./icon";

export type Tone = "neutral" | "accent" | "success" | "danger" | "warning" | "info";

const TONE: Record<Tone, string> = {
  neutral: "bg-white/8 text-ink-soft",
  accent: "bg-accent-soft text-accent-strong",
  success: "bg-success-soft text-success",
  danger: "bg-danger-soft text-danger",
  warning: "bg-warning-soft text-warning",
  info: "bg-info-soft text-info",
};

const DOT: Record<Tone, string> = {
  neutral: "bg-ink-muted",
  accent: "bg-accent",
  success: "bg-success",
  danger: "bg-danger",
  warning: "bg-warning",
  info: "bg-info",
};

/** A selectable filter chip (All · Pop · RnB). Selected chips turn solid white. */
export function Chip({
  selected,
  icon,
  className,
  children,
  type = "button",
  ...rest
}: { selected?: boolean; icon?: IconName; children: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type={type}
      aria-pressed={selected}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-caption font-medium whitespace-nowrap transition-colors duration-(--dur-fast)",
        selected ? "bg-ink text-canvas" : "glass-1 text-ink-soft hover:bg-white/8 hover:text-ink",
        className,
      )}
      {...rest}
    >
      {icon && <Icon name={icon} className="size-3.5" />}
      {children}
    </button>
  );
}

/** A static capsule label: a version tag, a model name, a count. */
export function Pill({ tone = "neutral", icon, className, children }: { tone?: Tone; icon?: IconName; className?: string; children: ReactNode }) {
  return (
    <span className={cn("inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-caption font-medium whitespace-nowrap", TONE[tone], className)}>
      {icon && <Icon name={icon} className="size-3.5" />}
      {children}
    </span>
  );
}

/** A small badge for statuses and tiers. */
export function Badge({ tone = "neutral", dot, className, children }: { tone?: Tone; dot?: boolean; className?: string; children: ReactNode }) {
  return (
    <span className={cn("inline-flex h-5 items-center gap-1 rounded-chip px-1.5 text-micro font-medium whitespace-nowrap", TONE[tone], className)}>
      {dot && <span className={cn("size-1.5 rounded-full", DOT[tone])} />}
      {children}
    </span>
  );
}

/** A change figure: +38% in green, −12% in red. Pass `invert` when lower is better (costs). */
export function DeltaBadge({ value, invert, className }: { value: number; invert?: boolean; className?: string }) {
  const good = invert ? value <= 0 : value >= 0;
  const text = `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(Math.round(value))}%`;
  return (
    <Badge tone={value === 0 ? "neutral" : good ? "success" : "danger"} className={cn("font-mono tabular-nums", className)}>
      {text}
    </Badge>
  );
}

/** A coloured status dot, with an optional soft glow (node headers, live states). */
export function StatusDot({ tone = "neutral", color, glow, pulse, className }: { tone?: Tone; color?: string; glow?: boolean; pulse?: boolean; className?: string }) {
  return (
    <span
      aria-hidden="true"
      style={color ? { background: color, boxShadow: glow ? `0 0 10px ${color}` : undefined } : undefined}
      className={cn("inline-block size-2 shrink-0 rounded-full", !color && DOT[tone], glow && !color && "shadow-[0_0_10px_currentColor]", pulse && "animate-pulse", className)}
    />
  );
}
