import { cn } from "./cn";

// The Gen brand: the play mark (a thick rounded play triangle), the "Gen" wordmark, app icons,
// and the primary brand gradient (#527DAA blue → #A8C5D1 mist → #F5D76E yellow). The gradient is defined once by
// <BrandDefs />, rendered in the root layout, and referenced by id from marks and gradient icons.

const GRADIENT_ID = "gen-brand-gradient";

/** The shared brand gradient. Render once per page (the root layout does). */
export function BrandDefs() {
  return (
    <svg aria-hidden="true" width="0" height="0" className="pointer-events-none absolute size-0 overflow-hidden">
      <defs>
        {/* userSpaceOnUse in a 24×24 box, so it works on any 24×24 icon or mark, even a flat line. */}
        <linearGradient id={GRADIENT_ID} gradientUnits="userSpaceOnUse" x1="3" y1="4" x2="21" y2="20">
          <stop offset="0" stopColor="#527daa" />
          <stop offset="0.5" stopColor="#a8c5d1" />
          <stop offset="1" stopColor="#f5d76e" />
        </linearGradient>
      </defs>
    </svg>
  );
}

const MARK_TRIANGLE = "M7 5.2 18.6 12 7 18.8z";

/**
 * The Gen mark. `tone`: "gradient" (brand), "mono" (currentColor, e.g. white on the gradient tile).
 * Decorative by default; pass `title` to give it an accessible name.
 */
export function LogoMark({ className = "size-8", tone = "gradient", title }: { className?: string; tone?: "gradient" | "mono"; title?: string }) {
  const stroke = tone === "gradient" ? `url(#${GRADIENT_ID})` : "currentColor";
  return (
    <svg viewBox="0 0 24 24" className={cn("shrink-0", className)} role={title ? "img" : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      {/* A thick play triangle with round joins: rounded outer corners and a play-shaped opening. */}
      <path d={MARK_TRIANGLE} fill="none" stroke={stroke} strokeWidth={5.2} strokeLinejoin="round" />
      {/* Folded-ribbon light: a soft highlight along the top edge, a shade along the left. */}
      {tone === "gradient" && (
        <>
          <path d="M7 3.9 18.6 10.7" fill="none" stroke="#fff" strokeOpacity={0.16} strokeWidth={2.2} strokeLinecap="round" />
          <path d="M5.8 5.2v13.6" fill="none" stroke="#000" strokeOpacity={0.12} strokeWidth={2} strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}

/** Mark plus the "Gen" wordmark: horizontal (mark left) or stacked (mark above). */
export function Logo({
  layout = "horizontal",
  tone = "gradient",
  size = "md",
  className,
}: {
  layout?: "horizontal" | "stacked";
  tone?: "gradient" | "mono";
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const mark = { sm: "size-7", md: "size-9", lg: "size-16" }[size];
  const word = { sm: "text-lead", md: "text-title", lg: "text-display" }[size];
  return (
    <span className={cn("inline-flex items-center", layout === "stacked" ? "flex-col gap-1" : "gap-2", className)}>
      <LogoMark className={mark} tone={tone} />
      <span className={cn("leading-none font-semibold tracking-tight text-ink", word)}>Gen</span>
    </span>
  );
}

const DARK_TILE = "bg-linear-to-b from-surface-3 to-canvas border border-line";
const APP_ICON = {
  dark: { tile: DARK_TILE, tone: "gradient" as const, mark: "" },
  light: { tile: "bg-white", tone: "gradient" as const, mark: "" },
  gradient: { tile: "bg-flare", tone: "mono" as const, mark: "text-white" },
  mono: { tile: DARK_TILE, tone: "mono" as const, mark: "text-white" },
};

/** The app icon: the mark on a rounded tile, in the brand's four variants. */
export function AppIcon({ variant = "dark", className = "size-16" }: { variant?: keyof typeof APP_ICON; className?: string }) {
  const v = APP_ICON[variant];
  return (
    <span aria-hidden="true" className={cn("inline-flex shrink-0 items-center justify-center rounded-[24%] shadow-card", v.tile, className)}>
      <LogoMark className={cn("size-[62%]", v.mark)} tone={v.tone} />
    </span>
  );
}
