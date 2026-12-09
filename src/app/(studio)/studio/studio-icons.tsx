"use client";

import { useId, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { TransitionName } from "@/lib/studio-timeline";

// Studio's icon buttons with a tooltip, and the transition pictures. Icons come from the UI kit.

import { IconButton as KitIconButton } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/ui/icon";

export { Icon, type IconName };

// The tooltip itself is drawn by the global [data-tip] rule in globals.css (top by default).
// Callers of tipAt set data-tip themselves but not data-tip-pos, so these classes move it.
const TIP_POS = {
  top: "",
  bottom: "after:bottom-auto after:top-[calc(100%+8px)]",
  end: "after:left-auto after:right-0 after:translate-x-0",
};
/** Kept for older callers: data-tip alone now draws the tooltip, shown on hover and keyboard focus. */
export const TIP = "relative";
export const tipAt = (pos: keyof typeof TIP_POS) => `${TIP} ${TIP_POS[pos]}`.trim();

/** An icon-only button; `label` is its tooltip and accessible name. A thin wrapper over the kit's IconButton. */
export function IconButton({
  variant = "outline",
  size = "sm",
  ...rest
}: { icon: IconName; label: string; tip?: keyof typeof TIP_POS; variant?: "outline" | "primary" | "danger" | "ghost"; shape?: "circle" | "square"; size?: "sm" | "md" | "lg" } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <KitIconButton variant={variant} size={size} {...rest} />;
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
