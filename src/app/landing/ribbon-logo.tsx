"use client";

import { useEffect, useId, useRef } from "react";

// The Gen ribbon mark: one band of even width bent round the three corners of the play triangle,
// trimmed by a rounded hexagon. When `animate` is on, the band starts at the top-left corner already
// cut to its final shape, runs forward round both corners and tucks its end under its own start,
// ending on the exact mark.

const BAND = [
  "M5.274 4.883 L9.2 7.15 L17.6 12 L21.526 9.733 L21.526 6.5 L12 1Z",
  "M21.526 9.733 L17.6 12 L9.2 16.85 L9.2 21.383 L12 23 L21.526 17.5Z",
  "M9.2 21.383 L9.2 16.85 L9.2 7.15 L5.274 4.883 L2.474 6.5 L2.474 17.5Z",
];
const HEX =
  "M9.922 2.2 Q12 1 14.078 2.2 L19.448 5.3 Q21.526 6.5 21.526 8.9 L21.526 15.1 Q21.526 17.5 19.448 18.7 L14.078 21.8 Q12 23 9.922 21.8 L4.552 18.7 Q2.474 17.5 2.474 15.1 L2.474 8.9 Q2.474 6.5 4.552 5.3Z";

type P = [number, number];
const W = 6.726;
const R = W / 2;
const C3 = Math.sqrt(3) / 2;
const add = (a: P, b: P): P => [a[0] + b[0], a[1] + b[1]];
const mul = (a: P, k: number): P => [a[0] * k, a[1] * k];
const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1]];
const dist = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1];
const TP: P = [17.6, 12];
const LL: P = [9.2, 16.85];
const UL: P = [9.2, 7.15];
const D0: P = [C3, 0.5];
const N0: P = [0.5, -C3];
const D1: P = [-C3, 0.5];
const N1: P = [0.5, C3];
const D2: P = [0, -1];
const N2: P = [-1, 0];

function lineX(p: P, d: P, q: P, e: P): P {
  const den = d[0] * e[1] - d[1] * e[0];
  const t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den;
  return add(p, mul(d, t));
}

// The band's centre line: along the top, round the right corner, down-left, round the bottom-left
// corner and up the left side.
const ENTRY = lineX(add(UL, mul(N0, R)), D0, [12, 1], [-C3, 0.5]);
const LEN0 = dist(ENTRY, add(TP, mul(N0, R)));
const ARC = (R * 2 * Math.PI) / 3;
const EDGE = dist(TP, LL);
const LEN4 = 16.85 - 1.5;
const BACK = 20;
const TAIL = 6;
type Piece = { line: true; a: P; d: P; len: number } | { line: false; c: P; a0: number; len: number };
const PIECES: Piece[] = [
  { line: true, a: sub(ENTRY, mul(D0, BACK)), d: D0, len: BACK + LEN0 },
  { line: false, c: TP, a0: -60, len: ARC },
  { line: true, a: add(TP, mul(N1, R)), d: D1, len: EDGE },
  { line: false, c: LL, a0: 60, len: ARC },
  { line: true, a: add(LL, mul(N2, R)), d: D2, len: LEN4 },
];
const CREASE1 = LEN0 + (R * Math.PI) / 6;
const CREASE2 = LEN0 + ARC + EDGE + (R * Math.PI) / 6;
const CREASE3 = LEN0 + 2 * ARC + EDGE + (16.85 - 5.208);
const END = LEN0 + 2 * ARC + EDGE + LEN4;
const UNDER = dot(UL, D0) + 0.6 - dot(ENTRY, D0); // where the start of the band lies over the end

function at(s: number): P {
  let u = s + BACK;
  for (let i = 0; i < PIECES.length; i++) {
    const p = PIECES[i];
    if (u <= p.len || i === PIECES.length - 1) {
      if (p.line) return add(p.a, mul(p.d, u));
      const a = (p.a0 * Math.PI) / 180 + u / R;
      return [p.c[0] + R * Math.cos(a), p.c[1] + R * Math.sin(a)];
    }
    u -= p.len;
  }
  return [0, 0];
}

function path(a: number, b: number): string {
  if (b <= a + 0.001) return "M0 0";
  const n = Math.max(1, Math.ceil((b - a) / 0.2));
  let d = "";
  for (let i = 0; i <= n; i++) {
    const p = at(a + ((b - a) * i) / n);
    d += `${i ? "L" : "M"}${p[0].toFixed(3)} ${p[1].toFixed(3)}`;
  }
  return d;
}

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const seg = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
const sine = (x: number) => 0.5 - 0.5 * Math.cos(Math.PI * x);
const ease = (x: number) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2.4) / 2);
const START = 0; // the head starts where the band enters the hexagon
const RUN = 3.4;

/** The paths at `t` seconds into the animation (the finished mark from about 3.5 s). */
function frame(t: number) {
  const head = START + (END - START) * ease(seg(t, 0, RUN));
  const tail = -TAIL; // the start is fixed in its final place from the first frame
  return {
    opacity: sine(seg(t, 0, 0.35)),
    top: path(tail, Math.min(head, UNDER)),
    first: path(Math.max(tail, UNDER - 0.6), Math.min(head, CREASE1 + 0.6)),
    second: path(Math.max(tail, CREASE1), Math.min(head, CREASE2 + 0.6)),
    third: path(Math.max(tail, CREASE2), head),
    shade: [sine(seg(head, CREASE1 + 0.3, CREASE1 + 5)), sine(seg(head, CREASE2 + 0.3, CREASE2 + 5)), sine(seg(head, CREASE3 - 1, END))],
  };
}

const FINAL = frame(RUN + 1);

export function RibbonLogo({ className, animate = false, delay = 0.2 }: { className?: string; animate?: boolean; delay?: number }) {
  const id = useId().replace(/:/g, "");
  const ref = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const svg = ref.current;
    if (!animate || !svg) return;
    const q = (k: string) => svg.querySelector<SVGElement>(`[data-k="${k}"]`)!;
    const els = { band: q("band"), top: q("top"), first: q("first"), second: q("second"), third: q("third"), shades: [q("s0"), q("s1"), q("s2")] };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      // No motion: just show the finished mark.
      els.band.setAttribute("opacity", "1");
      els.shades.forEach((s) => s.setAttribute("opacity", "1"));
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = (now - t0) / 1000 - delay;
      const f = frame(Math.max(0, t));
      els.band.setAttribute("opacity", t < 0 ? "0" : String(f.opacity));
      els.top.setAttribute("d", f.top);
      els.first.setAttribute("d", f.first);
      els.second.setAttribute("d", f.second);
      els.third.setAttribute("d", f.third);
      f.shade.forEach((o, i) => els.shades[i].setAttribute("opacity", String(o)));
      if (t < RUN + 0.5) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [animate, delay]);

  const g = (n: string) => `${n}-${id}`;
  return (
    <svg ref={ref} viewBox="1 0 22 24" className={className} role="img" aria-label="Gen">
      <defs>
        <linearGradient id={g("a")} gradientUnits="userSpaceOnUse" x1="5" y1="5" x2="21.5" y2="9">
          <stop offset="0" stopColor="#8fc8ee" />
          <stop offset="0.5" stopColor="#a8c5d1" />
          <stop offset="1" stopColor="#f5d76e" />
        </linearGradient>
        <linearGradient id={g("b")} gradientUnits="userSpaceOnUse" x1="9.2" y1="19" x2="21.5" y2="13">
          <stop offset="0" stopColor="#3a80b6" />
          <stop offset="0.18" stopColor="#5ba3d2" />
          <stop offset="0.58" stopColor="#a8c5d1" />
          <stop offset="1" stopColor="#f7d65f" />
        </linearGradient>
        <linearGradient id={g("c")} gradientUnits="userSpaceOnUse" x1="0" y1="4.6" x2="0" y2="21.6">
          <stop offset="0" stopColor="#2b5a90" />
          <stop offset="0.28" stopColor="#4682c0" />
          <stop offset="1" stopColor="#86bde6" />
        </linearGradient>
        <linearGradient id={g("h0")} gradientUnits="userSpaceOnUse" x1="18.6" y1="0" x2="21.6" y2="0">
          <stop offset="0" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#5a3f00" stopOpacity="0.26" />
        </linearGradient>
        <linearGradient id={g("h1")} gradientUnits="userSpaceOnUse" x1="12.4" y1="0" x2="9.2" y2="0">
          <stop offset="0" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#001a3a" stopOpacity="0.3" />
        </linearGradient>
        <linearGradient id={g("h2")} gradientUnits="userSpaceOnUse" x1="5.9" y1="8.6" x2="7.2" y2="6">
          <stop offset="0" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#001a3a" stopOpacity="0.32" />
        </linearGradient>
        {BAND.map((d, i) => (
          <clipPath key={i} id={g(`cb${i}`)}>
            <path d={d} />
          </clipPath>
        ))}
        <mask id={g("m")} maskUnits="userSpaceOnUse" x="-20" y="-20" width="64" height="64">
          <path d={HEX} fill="#fff" />
        </mask>
      </defs>
      <g data-k="band" mask={`url(#${g("m")})`} fill="none" strokeWidth={W} strokeLinejoin="round" opacity={animate ? 0 : 1}>
        <path data-k="first" d={FINAL.first} stroke={`url(#${g("a")})`} />
        <path data-k="second" d={FINAL.second} stroke={`url(#${g("b")})`} />
        <path data-k="third" d={FINAL.third} stroke={`url(#${g("c")})`} />
        <path data-k="top" d={FINAL.top} stroke={`url(#${g("a")})`} />
        {BAND.map((d, i) => (
          <path key={i} data-k={`s${i}`} d={d} stroke="none" fill={`url(#${g(`h${i}`)})`} clipPath={`url(#${g(`cb${i}`)})`} opacity={animate ? 0 : 1} />
        ))}
      </g>
    </svg>
  );
}
