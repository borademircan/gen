import { cn } from "./cn";

// Gen's icon set (the brand icon kit): 24×24 outline paths, 1.8 stroke, round caps and joins,
// rounded corners. No icon library. `tone="gradient"` strokes an icon with the brand gradient
// (blue → mist → yellow); the gradient itself is defined once in <BrandDefs /> in the root layout.

/** A rounded rectangle path. */
const rr = (x: number, y: number, w: number, h: number, r = 2.5) =>
  `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 -${r} ${r}h-${w - 2 * r}a${r} ${r} 0 0 1 -${r} -${r}v-${h - 2 * r}a${r} ${r} 0 0 1 ${r} -${r}z`;
/** A circle path. */
const c = (cx: number, cy: number, r: number) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 -${2 * r} 0z`;

const PLAY = "M8 5.3v13.4a1.2 1.2 0 0 0 1.8 1l10.3-6.7a1.2 1.2 0 0 0 0-2L9.8 4.3a1.2 1.2 0 0 0-1.8 1z";
const STACK = "M12 3.5 3.5 8 12 12.5 20.5 8z M3.5 12.5 12 17l8.5-4.5 M3.5 16.5 12 21l8.5-4.5";
const SLIDERS = `M4 6h8.5 M17.5 6H20 M4 12h2.5 M11.5 12H20 M4 18h10.5 M19.5 18h.5 ${c(15, 6, 2.5)} ${c(9, 12, 2.5)} ${c(17, 18, 2.5)}`;
const STAR = "M12 3c.7 4.7 3.6 7.6 8.5 9-4.9 1.4-7.8 4.3-8.5 9-.7-4.7-3.6-7.6-8.5-9 4.9-1.4 7.8-4.3 8.5-9z";
const PERSON = `${c(12, 8, 4)} M4.5 20.5a7.5 7.5 0 0 1 15 0`;
const TILES = `${rr(4, 4, 7, 7, 2)} ${rr(13, 4, 7, 7, 2)} ${rr(4, 13, 7, 7, 2)} ${rr(13, 13, 7, 7, 2)}`;
const GEAR = `${c(12, 12, 3)} M19.4 13.5l1.6 1.2-2 3.4-1.9-.7a7 7 0 0 1-2.1 1.2L14.7 21h-4l-.3-2.1a7 7 0 0 1-2.1-1.2l-1.9.7-2-3.4 1.6-1.2a7 7 0 0 1 0-2.6L4.4 9.9l2-3.4 1.9.7a7 7 0 0 1 2.1-1.2L10.7 4h4l.3 2.1a7 7 0 0 1 2.1 1.2l1.9-.7 2 3.4-1.6 1.2a7 7 0 0 1 0 2.6z`;

export const ICON_PATHS = {
  // Core: generation and flow (the brand's core kit)
  image: `${rr(3.5, 4.5, 17, 15, 3)} M3.5 16.5l4.5-4.5 4 4 3-3 5.5 5.5 ${c(15.5, 9.5, 1.5)}`,
  video: PLAY,
  voice: "M3.5 10.5v3 M7 8v8 M10.5 4.5v15 M14 7v10 M17.5 9.5v5 M21 11v2",
  music: `M9 17.5V6.2a1 1 0 0 1 .8-1l9-1.9a1 1 0 0 1 1.2 1V15.5 M9 9.5l11-2.3 ${c(6.5, 17.5, 2.5)} ${c(17.5, 15.5, 2.5)}`,
  flow: `${c(12, 5.5, 2.5)} ${c(5.5, 18, 2.5)} ${c(18.5, 18, 2.5)} M10.8 7.7 6.7 15.8 M13.2 7.7l4.1 8.1`,
  assets: STACK,
  parameters: SLIDERS,
  generate: STAR,
  model: "M12 3.2 19.8 7.6v8.8L12 20.8l-7.8-4.4V7.6z M4.2 7.6 12 12l7.8-4.4 M12 12v8.8",
  browser: `${rr(3, 4, 18, 16)} M3 9h18 M6.5 6.5h.01 M9.5 6.5h.01`,
  export: "M20 13.5V17.5a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5v-11A2.5 2.5 0 0 1 6.5 4h4 M14.5 4H20v5.5 M20 4l-8.5 8.5",
  // UI and utilities (the brand's utility kit)
  run: PLAY,
  stop: rr(5, 5, 14, 14, 3),
  rerun: "M19.5 10.5A7.8 7.8 0 0 0 5.6 7.2 M4.5 4v3.8h3.8 M4.5 13.5a7.8 7.8 0 0 0 13.9 3.3 M19.5 20v-3.8h-3.8",
  branch: `${c(6, 5, 2)} ${c(18, 5, 2)} ${c(12, 19, 2)} M6 7v.5a4.5 4.5 0 0 0 4.5 4.5h3A4.5 4.5 0 0 0 18 7.5V7 M12 12v5`,
  merge: `${c(6, 5, 2)} ${c(18, 19, 2)} M6 7v1.5a7.5 7.5 0 0 0 7.5 7.5H16 M6 7v14`,
  project: "M3.5 7.5A2.5 2.5 0 0 1 6 5h3.6a1.5 1.5 0 0 1 1.2.6L12 7.5h6a2.5 2.5 0 0 1 2.5 2.5v7A2.5 2.5 0 0 1 18 19.5H6A2.5 2.5 0 0 1 3.5 17z",
  folder: "M3.5 7.5A2.5 2.5 0 0 1 6 5h3.6a1.5 1.5 0 0 1 1.2.6L12 7.5h6a2.5 2.5 0 0 1 2.5 2.5v7A2.5 2.5 0 0 1 18 19.5H6A2.5 2.5 0 0 1 3.5 17z M3.5 10.5h17",
  canvas: TILES,
  user: PERSON,
  system: GEAR,
  stack: STACK,
  sliders: SLIDERS,
  // Media and making
  mic: `${rr(9, 3, 6, 11, 3)} M5.5 11a6.5 6.5 0 0 0 13 0 M12 17.5v3.5`,
  edit: "M4 20h4L19 9a2.1 2.1 0 0 0 0-3l-1-1a2.1 2.1 0 0 0-3 0L4 16z M14 6l4 4",
  character: PERSON,
  avatar: `${rr(3.5, 3.5, 17, 17, 4)} ${c(12, 10, 3)} M7 20.2c.9-2.6 2.8-4.2 5-4.2s4.1 1.6 5 4.2`,
  talk: "M6.5 4.5h11A2.5 2.5 0 0 1 20 7v6.5a2.5 2.5 0 0 1-2.5 2.5H10l-5.2 3.8a.5.5 0 0 1-.8-.4V7a2.5 2.5 0 0 1 2.5-2.5z M8 9h8 M8 12.5h5",
  apps: "M13 3 5 14h6l-1 7 8-11h-6z",
  studio: `${rr(3, 5, 18, 14, 3)} M3 10h18 M8 5v5 M13 5v5 M10.5 13v3.2l2.8-1.6z`,
  library: STACK,
  chart: "M4 20h16 M7 16v-5 M12 16V5 M17 16V9",
  spend: "M12 3v18 M16 7.5c0-1.9-1.8-3-4-3s-4 1.1-4 3 1.8 2.6 4 3 4 1.1 4 3-1.8 3-4 3-4-1.1-4-3",
  keys: `${c(9, 9, 4.5)} M12.2 12.2 20 20 M17 17l2.2-2.2`,
  sparkles: STAR,
  wand: "M4 20 15 9 M14 4v3 M12.5 5.5h3 M19 9v3 M17.5 10.5h3 M17 3l1 1",
  layers: STACK,
  palette:
    "M12 3a9 9 0 1 0 0 18c1.1 0 1.5-.8 1.5-1.6 0-1.3-1-1.6-1-2.6 0-.9.7-1.5 1.6-1.5H16a5 5 0 0 0 5-5c0-4-4-7.3-9-7.3z M7.5 11.5h.01 M10 7.5h.01 M15 7.5h.01",
  // Playback
  play: PLAY,
  pause: `${rr(6, 4.5, 4, 15, 2)} ${rr(14, 4.5, 4, 15, 2)}`,
  prev: "M6 5v14 M18.2 5.6 9.6 11.2a1 1 0 0 0 0 1.6l8.6 5.6a.8.8 0 0 0 1.2-.7V6.3a.8.8 0 0 0-1.2-.7z",
  next: "M18 5v14 M5.8 5.6l8.6 5.6a1 1 0 0 1 0 1.6l-8.6 5.6a.8.8 0 0 1-1.2-.7V6.3a.8.8 0 0 1 1.2-.7z",
  back10: "M4 12a8 8 0 1 0 2.3-5.7 M4 4v4h4 M10 10v5 M13 10h2v5h-2z",
  fwd10: "M20 12a8 8 0 1 1-2.3-5.7 M20 4v4h-4 M9 10v5 M12 10h2v5h-2z",
  volume: "M4 9.5A1.5 1.5 0 0 1 5.5 8H8l5-3.5v15L8 16H5.5A1.5 1.5 0 0 1 4 14.5z M16.5 9a4 4 0 0 1 0 6 M19 6.5a8 8 0 0 1 0 11",
  playhead: "M12 3v18 M8 3h8l-4 4z",
  timeline: "M3 12h18 M6 8v8 M12 6v12 M18 9v6",
  cut: `${c(6, 7, 3)} ${c(6, 17, 3)} M8.6 8.6 20 18 M8.6 15.4 20 6`,
  render: `${rr(3.5, 4.5, 17, 15, 3)} M10.5 9.2v5.6l4.6-2.8z`,
  // Actions
  plus: "M12 5v14 M5 12h14",
  minus: "M5 12h14",
  x: "M6 6l12 12 M18 6 6 18",
  check: "M5 12.5l4.5 4.5L19 7.5",
  copy: `${rr(8.5, 8.5, 12, 12, 2.5)} M15.5 8.5V6A2.5 2.5 0 0 0 13 3.5H6A2.5 2.5 0 0 0 3.5 6v7A2.5 2.5 0 0 0 6 15.5h2.5`,
  trash: "M4 7h16 M10 11v6 M14 11v6 M6 7l1 12a1.5 1.5 0 0 0 1.5 1.4h7a1.5 1.5 0 0 0 1.5-1.4l1-12 M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2",
  replace: "M4 8h13l-3-3 M20 16H7l3 3",
  upload: "M12 16V4 M7 9l5-5 5 5 M4 16.5v1.5A2 2 0 0 0 6 20h12a2 2 0 0 0 2-2v-1.5",
  download: "M12 4v12 M7 11l5 5 5-5 M4 16.5v1.5A2 2 0 0 0 6 20h12a2 2 0 0 0 2-2v-1.5",
  /** Download every file: a download arrow on the front one of two stacked sheets. */
  downloadAll: `${rr(3, 7, 14, 14)} M7 7V5.5A2.5 2.5 0 0 1 9.5 3h9A2.5 2.5 0 0 1 21 5.5v9a2.5 2.5 0 0 1-2.5 2.5H17 M10 10.5v6.5 M7.5 14.5l2.5 2.5 2.5-2.5`,
  refresh: "M19.5 10.5A7.8 7.8 0 0 0 5.6 7.2 M4.5 4v3.8h3.8 M4.5 13.5a7.8 7.8 0 0 0 13.9 3.3 M19.5 20v-3.8h-3.8",
  search: `${c(11, 11, 7)} M20 20l-4-4`,
  filter: "M4.8 5h14.4a.8.8 0 0 1 .6 1.3L14 13v5.5l-4-2V13L4.2 6.3A.8.8 0 0 1 4.8 5z",
  settings: SLIDERS,
  more: "M5 12h.01 M12 12h.01 M19 12h.01",
  heart: "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z",
  bell: "M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z M10 20.5a2 2 0 0 0 4 0",
  share: "M12 4v11 M8 8l4-4 4 4 M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  logout: "M14 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3 M10 8l-4 4 4 4 M6 12h10",
  // Layout and navigation
  home: "M4 11l8-7 8 7 M6 9.5V18a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V9.5",
  grid: TILES,
  board: `${rr(3, 4, 8, 6, 2)} ${rr(13, 4, 8, 6, 2)} M3 13h8 M3 16h6 M13 13h8 M13 16h6 M3 20h8 M13 20h8`,
  list: "M9 6h11 M9 12h11 M9 18h11 M4 6h.01 M4 12h.01 M4 18h.01",
  zoomIn: `${c(10, 10, 7)} M21 21l-6-6 M10 7v6 M7 10h6`,
  zoomOut: `${c(10, 10, 7)} M21 21l-6-6 M7 10h6`,
  fit: "M3 12h18 M7 8l-4 4 4 4 M17 8l4 4-4 4",
  expand: "M4 9V4h5 M20 9V4h-5 M4 15v5h5 M20 15v5h-5",
  shrink: "M9 4v5H4 M15 4v5h5 M9 20v-5H4 M15 20v-5h5",
  left: "M19 12H5 M11 6l-6 6 6 6",
  right: "M5 12h14 M13 6l6 6-6 6",
  back: "M15 6l-6 6 6 6",
  undo: "M9 14 4 9l5-5 M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
  redo: "M15 14l5-5-5-5 M20 9H9.5a5.5 5.5 0 0 0 0 11H13",
  lock: `${rr(5.5, 10.5, 13, 10, 2.5)} M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5`,
  mail: `${rr(3.5, 5.5, 17, 13, 2.5)} M4 7.5l8 5.5 8-5.5`,
  chevronDown: "M6 9l6 6 6-6",
  chevronRight: "M9 6l6 6-6 6",
  // Status
  info: `${c(12, 12, 9)} M12 11v5 M12 8h.01`,
  warning: "M10.3 4.9 3 17.5a2 2 0 0 0 1.7 3h14.6a2 2 0 0 0 1.7-3L13.7 4.9a2 2 0 0 0-3.4 0z M12 10v3.5 M12 17h.01",
  clock: `${c(12, 12, 9)} M12 7v5l3 2`,
  calendar: `${rr(3, 5, 18, 16, 2)} M3 10h18 M8 3v4 M16 3v4 M8 14h.01 M12 14h.01 M16 14h.01 M8 17h.01 M12 17h.01`,
  color: rr(5, 5, 14, 14, 3),
  // Design shapes and layer controls
  circle: c(12, 12, 8),
  triangle: "M12 4.5 3.5 19h17z",
  star: "M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9 6.8 19.6l1-5.8-4.3-4.1 5.9-.9z",
  line: "M5 19 19 5",
  chevronUp: "M6 15l6-6 6 6",
  eye: `M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z ${c(12, 12, 3)}`,
  eyeOff: "M3 3l18 18 M10.6 5.6A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-2.9 3.7 M6.6 6.9A15.7 15.7 0 0 0 2.5 12s3.5 6.5 9.5 6.5a9 9 0 0 0 4-.9 M9.9 9.9a3 3 0 0 0 4.2 4.2",
  text: "M5 7V5h14v2 M12 5v14 M9 19h6",
};
export type IconName = keyof typeof ICON_PATHS;

/** The brand gradient used by `tone="gradient"` icons (defined once in <BrandDefs /> in the root layout). */
export const BRAND_GRADIENT_URL = "url(#gen-brand-gradient)";

export function Icon({
  name,
  className = "size-4",
  strokeWidth = 1.8,
  tone = "current",
}: {
  name: IconName;
  className?: string;
  strokeWidth?: number;
  /** "current": the text colour. "gradient": the brand blue → mist → yellow gradient. */
  tone?: "current" | "gradient";
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={cn("shrink-0", className)}
      fill="none"
      stroke={tone === "gradient" ? BRAND_GRADIENT_URL : "currentColor"}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}

const TILE_SIZE = {
  sm: "size-9 rounded-[11px] [&>svg]:size-[18px]",
  md: "size-12 rounded-[14px] [&>svg]:size-6",
  lg: "size-16 rounded-[18px] [&>svg]:size-8",
};

/** A core icon on its rounded dark tile, stroked with the brand gradient (the brand's "core" icon kit). */
export function IconTile({ icon, size = "md", className }: { icon: IconName; size?: keyof typeof TILE_SIZE; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center border border-line bg-linear-to-b from-surface-3 to-surface-1 shadow-[inset_0_1px_0_rgb(255_255_255/0.06),0_6px_16px_-8px_rgb(0_0_0/0.8)]",
        TILE_SIZE[size],
        className,
      )}
    >
      <Icon name={icon} tone="gradient" />
    </span>
  );
}

export function Spinner({ className = "size-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={cn("animate-spin", className)} fill="none">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.18" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}
