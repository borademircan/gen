"use client";

import { useId, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { TransitionName } from "@/lib/studio-timeline";

// Studio's icons (24×24 outlines), icon buttons with a tooltip, and the transition pictures.

const PATHS = {
  play: "M7 4v16l13-8z",
  pause: "M7 4h3v16H7z M14 4h3v16h-3z",
  cut: "M6 4a3 3 0 1 1 0 6a3 3 0 1 1 0-6z M6 14a3 3 0 1 1 0 6a3 3 0 1 1 0-6z M8.6 8.6 20 18 M8.6 15.4 20 6",
  grid: "M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z",
  timeline: "M3 12h18 M6 8v8 M12 6v12 M18 9v6",
  board: "M3 4h8v6H3z M13 4h8v6h-8z M3 13h8 M3 16h6 M13 13h8 M13 16h6 M3 20h8 M13 20h8",
  zoomIn: "M10 3a7 7 0 1 1 0 14a7 7 0 1 1 0-14z M21 21l-6-6 M10 7v6 M7 10h6",
  zoomOut: "M10 3a7 7 0 1 1 0 14a7 7 0 1 1 0-14z M21 21l-6-6 M7 10h6",
  fit: "M3 12h18 M7 8l-4 4 4 4 M17 8l4 4-4 4",
  plus: "M12 5v14 M5 12h14",
  minus: "M5 12h14",
  left: "M19 12H5 M11 6l-6 6 6 6",
  right: "M5 12h14 M13 6l6 6-6 6",
  copy: "M8 8h12v12H8z M16 8V4H4v12h4",
  trash: "M4 7h16 M10 11v6 M14 11v6 M6 7l1 13h10l1-13 M9 7V4h6v3",
  replace: "M4 8h13l-3-3 M20 16H7l3 3",
  render: "M4 5h16v14H4z M10 9v6l5-3z",
  x: "M6 6l12 12 M18 6 6 18",
  video: "M3 6h12v12H3z M15 10l6-3v10l-6-3",
  image: "M4 5h16v14H4z M4 15l4-4 4 4 3-3 5 5",
  color: "M5 5h14v14H5z",
  text: "M5 7V5h14v2 M12 5v14 M9 19h6",
  sparkles: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z M19 15l.8 2.2 2.2.8-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z",
  upload: "M12 16V4 M7 9l5-5 5 5 M4 17v3h16v-3",
  refresh: "M20 12a8 8 0 1 1-2.3-5.7 M20 4v5h-5",
  back: "M15 6l-6 6 6 6",
  music: "M9 18V5l11-2v13 M9 18a3 3 0 1 1-6 0a3 3 0 1 1 6 0z M20 16a3 3 0 1 1-6 0a3 3 0 1 1 6 0z",
  mic: "M9 4a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z M5 11a7 7 0 0 0 14 0 M12 18v3",
  playhead: "M12 3v18 M8 3h8l-4 4z",
  layers: "M12 3 2 8l10 5 10-5z M2 13l10 5 10-5 M2 17.5l10 5 10-5",
  edit: "M4 20h4L19 9l-4-4L4 16z M14 6l4 4",
};
export type IconName = keyof typeof PATHS;

export function Icon({ name, className = "size-4" }: { name: IconName; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name]} />
    </svg>
  );
}

const TIP_POS = {
  top: "after:bottom-[calc(100%+6px)] after:left-1/2 after:-translate-x-1/2",
  bottom: "after:top-[calc(100%+6px)] after:left-1/2 after:-translate-x-1/2",
  end: "after:bottom-[calc(100%+6px)] after:right-0",
};
/** A tooltip from the element's data-tip, shown on hover and keyboard focus. */
export const TIP =
  "relative after:pointer-events-none after:absolute after:z-40 after:whitespace-nowrap after:rounded after:bg-white after:px-1.5 after:py-0.5 after:text-[11px] after:font-normal after:text-black after:opacity-0 after:content-[attr(data-tip)] hover:after:opacity-100 focus-visible:after:opacity-100";
export const tipAt = (pos: keyof typeof TIP_POS) => `${TIP} ${TIP_POS[pos]}`;

/** An icon-only button; `label` is its tooltip and accessible name. */
export function IconButton({
  icon,
  label,
  tip = "top",
  variant = "outline",
  className = "",
  ...rest
}: { icon: IconName; label: string; tip?: keyof typeof TIP_POS; variant?: "outline" | "primary" | "danger" | "ghost" } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const look = {
    outline: "border border-white/15 text-white/80 hover:bg-white/10 hover:text-white",
    ghost: "text-white/70 hover:bg-white/10 hover:text-white",
    primary: "bg-white text-black hover:bg-white/85",
    danger: "border border-white/15 text-red-300 hover:bg-red-500/15",
  }[variant];
  return (
    <button type="button" aria-label={label} data-tip={label} className={`${tipAt(tip)} inline-flex size-8 shrink-0 items-center justify-center rounded-md disabled:opacity-40 ${look} ${className}`} {...rest}>
      <Icon name={icon} />
    </button>
  );
}

const A = "#7F77DD";
const B = "#1D9E75";

/** A transition drawn halfway through: the ending scene in purple, the next one in green. */
export function TransitionIcon({ name, width = 60 }: { name: TransitionName; width?: number }) {
  const clip = useId();
  const r = (x: number, y: number, w: number, h: number, fill: string, opacity?: number) => <rect x={x} y={y} width={w} height={h} fill={fill} opacity={opacity} />;
  const arrow = (d: string) => <path d={d} stroke="#fff" strokeWidth={1.5} fill="none" strokeLinecap="round" strokeLinejoin="round" />;
  let body: ReactNode;
  switch (name) {
    case "Cut":
      body = (<>{r(0, 0, 28, 34, A)}{r(32, 0, 28, 34, B)}</>);
      break;
    case "Crossfade":
      body = (<>{r(0, 0, 60, 34, A)}{r(0, 0, 60, 34, B, 0.5)}</>);
      break;
    case "Fade to black":
      body = (<>{r(0, 0, 18, 34, A)}{r(21, 0, 18, 34, "#2C2C2A")}{r(42, 0, 18, 34, B)}</>);
      break;
    case "Fade to white":
      body = (<>{r(0, 0, 18, 34, A)}<rect x={21.5} y={0.5} width={17} height={33} fill="#fff" stroke="#B4B2A9" />{r(42, 0, 18, 34, B)}</>);
      break;
    case "Slide left":
      body = (<>{r(-22, 0, 60, 34, A)}{r(40, 0, 60, 34, B)}{arrow("M52 17H30M34 13L30 17L34 21")}</>);
      break;
    case "Push up":
      body = (<>{r(0, -14, 60, 34, A)}{r(0, 22, 60, 34, B)}{arrow("M30 30V12M26 16L30 12L34 16")}</>);
      break;
    case "Wipe left":
      body = (<>{r(0, 0, 60, 34, A)}{r(24, 0, 36, 34, B)}<line x1={24} y1={0} x2={24} y2={34} stroke="#fff" strokeWidth={1.5} />{arrow("M44 17H32M35 14L32 17L35 20")}</>);
      break;
    case "Circle open":
      body = (<>{r(0, 0, 60, 34, A)}<circle cx={30} cy={17} r={11} fill={B} /></>);
      break;
    case "Zoom in":
      body = (<>{r(0, 0, 60, 34, A)}{r(20, 11, 20, 12, B)}{arrow("M20 11L4 2M40 11L56 2M20 23L4 32M40 23L56 32")}</>);
      break;
    case "Dissolve":
      body = (
        <>
          {r(0, 0, 60, 34, A)}
          {[[3, 3], [15, 8], [27, 2], [40, 6], [52, 3], [8, 15], [21, 19], [33, 14], [46, 18], [4, 26], [17, 28], [29, 25], [42, 27], [54, 24], [50, 12], [10, 8]].map(([x, y]) => (
            <rect key={`${x}-${y}`} x={x} y={y} width={5} height={5} fill={B} />
          ))}
        </>
      );
      break;
    case "Pixelize":
      body = Array.from({ length: 18 }, (_, k) => {
        const i = k % 6;
        const j = Math.floor(k / 6);
        const mix = (i + j * 2) % 5;
        return <rect key={k} x={i * 10} y={j * 11.34} width={10} height={11.34} fill={i > 3 || (i > 1 && mix < 2) ? B : A} />;
      });
      break;
    case "Clock wipe":
      body = (<>{r(0, 0, 60, 34, A)}<path d="M30 17L30 -20L80 -20L80 60L-20 60L-20 17Z" fill={B} />{arrow("M30 17V0")}</>);
      break;
  }
  return (
    <svg width={width} height={Math.round((width * 34) / 60)} viewBox="0 0 60 34" role="img" aria-label={name} className="block">
      <defs>
        <clipPath id={clip}>
          <rect width={60} height={34} rx={4} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clip})`}>{body}</g>
    </svg>
  );
}
