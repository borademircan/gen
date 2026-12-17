import Link from "next/link";
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";
import { Icon, Spinner, type IconName } from "./icon";

export type ButtonVariant = "glass" | "ghost" | "outline" | "primary" | "flare" | "success" | "danger";
export type ButtonSize = "sm" | "md" | "lg";
export type TipPos = "top" | "bottom" | "end" | "right";

const VARIANT: Record<ButtonVariant, string> = {
  glass: "glass-2 text-ink-soft hover:text-ink hover:bg-surface-3/80",
  ghost: "text-ink-muted hover:bg-white/8 hover:text-ink",
  outline: "border border-line-strong text-ink-soft hover:bg-white/6 hover:text-ink",
  primary: "bg-ink text-canvas hover:bg-white shadow-card",
  flare: "bg-flare text-canvas shadow-glow-flare hover:brightness-110",
  success: "bg-success text-canvas shadow-glow-success hover:brightness-105",
  danger: "border border-danger/30 bg-danger-soft text-danger hover:bg-danger/25",
};

const ICON_SIZE: Record<ButtonSize, string> = { sm: "size-7", md: "size-9", lg: "size-11" };
const GLYPH: Record<ButtonSize, string> = { sm: "size-3.5", md: "size-[18px]", lg: "size-5" };
const TEXT_SIZE: Record<ButtonSize, string> = {
  sm: "h-7 gap-1.5 px-3 text-caption",
  md: "h-9 gap-2 px-4 text-body",
  lg: "h-11 gap-2 px-5 text-lead",
};

const BASE =
  "inline-flex shrink-0 items-center justify-center font-medium select-none transition-[background-color,color,box-shadow,filter,transform] duration-(--dur-fast) ease-out-soft active:scale-[0.96] disabled:pointer-events-none disabled:opacity-40";

/** Classes for an icon-only control, for elements that can't use IconButton (labels, summaries). */
export function iconButtonClass({ variant = "glass", size = "md", shape = "circle" }: { variant?: ButtonVariant; size?: ButtonSize; shape?: "circle" | "square" } = {}) {
  return cn(BASE, ICON_SIZE[size], shape === "circle" ? "rounded-full" : "rounded-control", VARIANT[variant]);
}

/** Classes for a text button. */
export function buttonClass({ variant = "primary", size = "md" }: { variant?: ButtonVariant; size?: ButtonSize } = {}) {
  return cn(BASE, "rounded-full whitespace-nowrap", TEXT_SIZE[size], VARIANT[variant]);
}

type IconOnly = {
  icon: IconName;
  /** The tooltip and accessible name. Required: studio buttons are icon-only. */
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  shape?: "circle" | "square";
  tip?: TipPos;
  /** Shows a spinner in place of the icon. */
  busy?: boolean;
};

/** An icon-only button. `label` becomes its tooltip and accessible name. */
export function IconButton({
  icon,
  label,
  variant,
  size = "md",
  shape,
  tip = "top",
  busy,
  className,
  type = "button",
  ...rest
}: IconOnly & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type={type}
      aria-label={label}
      data-tip={label}
      data-tip-pos={tip === "top" ? undefined : tip}
      aria-busy={busy || undefined}
      className={cn(iconButtonClass({ variant, size, shape }), className)}
      {...rest}
    >
      {busy ? <Spinner className={GLYPH[size]} /> : <Icon name={icon} className={GLYPH[size]} />}
    </button>
  );
}

/** An icon-only link (navigation that looks like an IconButton). */
export function IconLink({
  icon,
  label,
  variant,
  size = "md",
  shape,
  tip = "top",
  href,
  className,
  ...rest
}: Omit<IconOnly, "busy"> & { href: string } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  const props = {
    href,
    "aria-label": label,
    "data-tip": label,
    "data-tip-pos": tip === "top" ? undefined : tip,
    className: cn(iconButtonClass({ variant, size, shape }), className),
    ...rest,
  };
  const glyph = <Icon name={icon} className={GLYPH[size]} />;
  // A file (a download, an API route or stored media) is a plain link: Next's <Link> would fetch it
  // ahead of a click as if it were a page, downloading every file a gallery shows.
  if (rest.download !== undefined || /^\/(api|media)\//.test(href)) return <a {...props}>{glyph}</a>;
  return <Link {...props}>{glyph}</Link>;
}

/**
 * A text button, for the few places that need words: sign-in, the setup wizard, a dialog's
 * confirm. Studio tool bars use IconButton.
 */
export function Button({
  variant,
  size = "md",
  icon,
  busy,
  className,
  children,
  type = "button",
  ...rest
}: { variant?: ButtonVariant; size?: ButtonSize; icon?: IconName; busy?: boolean; children: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type={type} aria-busy={busy || undefined} className={cn(buttonClass({ variant, size }), className)} {...rest}>
      {busy ? <Spinner className={GLYPH[size]} /> : icon ? <Icon name={icon} className={GLYPH[size]} /> : null}
      {children}
    </button>
  );
}

/** A group of icon buttons sitting in one glass capsule (zoom controls, player transport). */
export function ButtonGroup({ children, className, vertical }: { children: ReactNode; className?: string; vertical?: boolean }) {
  return (
    <div role="group" className={cn("glass-2 inline-flex items-center gap-1 rounded-full p-1", vertical && "flex-col", className)}>
      {children}
    </div>
  );
}
