import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "./cn";
import { Icon, type IconName } from "./icon";

/** Soft cover gradients for media without a picture (voices, songs, empty boards). */
export const COVER_GRADIENTS = [
  "linear-gradient(140deg, #527daa 0%, #a8c5d1 55%, #f5d76e 100%)",
  "linear-gradient(140deg, #a8c5d1 0%, #527daa 55%, #2a4567 100%)",
  "linear-gradient(140deg, #fbe7a1 0%, #f5d76e 50%, #b8953a 100%)",
  "linear-gradient(140deg, #6f9cc9 0%, #527daa 50%, #a8c5d1 100%)",
  "linear-gradient(140deg, #dfeaee 0%, #a8c5d1 50%, #527daa 100%)",
  "linear-gradient(140deg, #38384a 0%, #1b1b24 100%)",
];

/** Picks a stable gradient for an id, so the same item always gets the same colour. */
export function coverFor(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return COVER_GRADIENTS[Math.abs(h) % (COVER_GRADIENTS.length - 1)];
}

/** A small square cover: a picture, a gradient, or an icon on glass. */
export function Thumb({ src, gradient, icon, round, className }: { src?: string | null; gradient?: string; icon?: IconName; round?: boolean; className?: string }) {
  return (
    <span
      style={!src && gradient ? { backgroundImage: gradient } : undefined}
      className={cn("relative flex size-12 shrink-0 items-center justify-center overflow-hidden bg-surface-3 text-ink-soft", round ? "rounded-full" : "rounded-control", className)}
    >
      {src ? (
        // Plain <img>: media is served by our own /media route, not next/image.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" loading="lazy" className="size-full object-cover" />
      ) : icon ? (
        <Icon name={icon} className="size-5" />
      ) : null}
    </span>
  );
}

/** A list row: cover, title and subtitle, a meta figure (duration, price) and trailing actions. */
export function ListRow({
  thumb,
  title,
  subtitle,
  meta,
  actions,
  href,
  active,
  className,
}: {
  thumb?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  href?: string;
  active?: boolean;
  className?: string;
}) {
  const main = (
    <>
      {thumb}
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate text-body font-medium", active ? "text-accent-strong" : "text-ink")}>{title}</span>
        {subtitle && <span className="block truncate text-caption text-ink-muted">{subtitle}</span>}
      </span>
      {meta && <span className="shrink-0 font-mono text-caption tabular-nums text-ink-muted">{meta}</span>}
    </>
  );
  return (
    <div
      className={cn(
        "group flex items-center gap-3 rounded-card border border-line bg-surface-2/70 p-2.5 pr-3 transition-colors duration-(--dur-fast) hover:bg-surface-3/80",
        active && "border-accent/30 bg-accent-soft",
        className,
      )}
    >
      {href ? (
        <Link href={href} className="flex min-w-0 flex-1 items-center gap-3">
          {main}
        </Link>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-3">{main}</div>
      )}
      {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
    </div>
  );
}

/**
 * A media tile: a cover (picture, video still or gradient) with the title over its foot.
 * `corner` sits top-left (a type glyph), `action` top-right (a menu or select box).
 */
export function MediaCard({
  title,
  subtitle,
  src,
  gradient,
  corner,
  action,
  href,
  aspect = "square",
  overlayText = true,
  playable,
  selected,
  className,
  children,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  src?: string | null;
  gradient?: string;
  corner?: IconName;
  action?: ReactNode;
  href?: string;
  aspect?: "square" | "video" | "portrait" | "auto";
  /** Title over the picture (true) or below it (false). */
  overlayText?: boolean;
  /** Shows a play glyph on hover. */
  playable?: boolean;
  selected?: boolean;
  className?: string;
  /** Custom cover content (a <video>, an AssetPreview) in place of src/gradient. */
  children?: ReactNode;
}) {
  const ratio = { square: "aspect-square", video: "aspect-video", portrait: "aspect-[3/4]", auto: "" }[aspect];
  const cover = (
    <div
      style={!src && !children ? { backgroundImage: gradient ?? COVER_GRADIENTS[5] } : undefined}
      className={cn("relative overflow-hidden rounded-card bg-surface-3", ratio, selected && "ring-2 ring-accent ring-offset-2 ring-offset-canvas")}
    >
      {children ??
        (src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="" loading="lazy" decoding="async" className="size-full object-cover transition-transform duration-(--dur-slow) ease-out-soft group-hover:scale-[1.03]" />
        ) : null)}
      {corner && (
        <span className="glass-2 absolute top-3 left-3 flex size-8 items-center justify-center rounded-full text-ink">
          <Icon name={corner} className="size-4" />
        </span>
      )}
      {playable && (
        <span className="absolute inset-0 flex items-center justify-center bg-black/25 opacity-0 transition-opacity duration-(--dur-base) group-hover:opacity-100">
          <span className="glass-3 flex size-14 items-center justify-center rounded-full text-ink">
            <Icon name="play" className="size-6" />
          </span>
        </span>
      )}
      {overlayText && (title || subtitle) && (
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 via-black/25 to-transparent p-4 pt-10">
          {title && <p className="truncate text-lead font-medium text-white">{title}</p>}
          {subtitle && <p className="truncate text-caption text-white/75">{subtitle}</p>}
        </div>
      )}
    </div>
  );
  const caption = !overlayText && (title || subtitle) && (
    <div className="mt-2.5 space-y-0.5 px-0.5">
      {title && <p className="truncate text-body font-medium text-ink">{title}</p>}
      {subtitle && <p className="truncate text-caption text-ink-muted">{subtitle}</p>}
    </div>
  );
  return (
    <div className={cn("group relative min-w-0", className)}>
      {/* The caption sits inside the link, so the title names it and is clickable too. */}
      {href ? (
        <Link href={href} className="block rounded-card">
          {cover}
          {caption}
        </Link>
      ) : (
        <>
          {cover}
          {caption}
        </>
      )}
      {action && <div className="absolute top-3 right-3 z-10">{action}</div>}
    </div>
  );
}
