import type { ReactNode } from "react";
import { cn } from "@/components/ui";

/** `since`: the number is for the days from then to this one, not split up yet. */
export type Point = { day: string; value: number | undefined; since?: string };

export const shortDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** The next round number at or above the highest bar, so the scale reads easily. Even, so its half is whole. */
export function scaleTop(max: number): number {
  if (max <= 2) return 2;
  const ten = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 4, 6, 8, 10].map((k) => k * ten).find((v) => v >= max && v % 2 === 0) ?? 10 * ten;
}

/** The lowest, middle and highest number beside a line: whole numbers with some room around it, not from zero. */
export function lineScale(values: number[]): [number, number, number] {
  const [min, max] = [Math.min(...values), Math.max(...values)];
  const half = Math.max(2, Math.ceil((max - min) * 0.6));
  const low = Math.max(0, Math.round((min + max) / 2) - half);
  return [low, low + half, low + 2 * half];
}

/** The scale on the left, its lines, and the first, middle and last day below. */
function Frame({ scale, points, show, className, children }: { scale: [number, number, number]; points: Point[]; show: (v: number) => string; className: string; children: ReactNode }) {
  const ticks = [points[0], points[Math.floor((points.length - 1) / 2)], points[points.length - 1]];
  return (
    <div className="grid grid-cols-[auto_1fr] gap-x-3">
      <div className={cn("flex flex-col justify-between text-right font-mono text-caption leading-none tabular-nums text-ink-muted", className)} aria-hidden="true">
        {[...scale].reverse().map((v) => (
          <span key={v}>{show(v)}</span>
        ))}
      </div>
      <div className={cn("relative py-1.5", className)}>
        <div className="absolute inset-x-0 inset-y-1.5 flex flex-col justify-between" aria-hidden="true">
          <span className="border-t border-line" />
          <span className="border-t border-line" />
          <span className="border-t border-line-strong" />
        </div>
        {children}
      </div>
      <div className="col-start-2 mt-1.5 flex justify-between text-caption text-ink-muted" aria-hidden="true">
        {ticks.map((p) => (
          <span key={p.day}>{shortDay(p.day)}</span>
        ))}
      </div>
    </div>
  );
}

/** One bar a day. A day without numbers stays empty, which isn't the same as zero. */
export function DayChart({ points, show, label }: { points: Point[]; show: (v: number) => string; label: string }) {
  const top = scaleTop(Math.max(0, ...points.map((p) => p.value ?? 0)));
  return (
    <Frame scale={[0, top / 2, top]} points={points} show={show} className="h-56">
      <ul className={cn("relative flex h-full items-end", points.length > 60 ? "gap-px" : "gap-0.5")} aria-label={label}>
        {points.map(({ day, value, since }) => {
          const text = `${since && since !== day ? `${shortDay(since)} to ` : ""}${shortDay(day)}: ${value === undefined ? "no numbers" : show(value)}${since ? ", not split by day yet" : ""}`;
          return (
            <li key={day} data-tip={text} className="group flex h-full min-w-0 flex-1 items-end justify-center rounded-t-[4px] hover:bg-white/[0.04]">
              <span className="sr-only">{text}</span>
              <Bar value={value} top={top} className={cn("max-w-6 rounded-t-[4px] group-hover:bg-accent-strong", since && "opacity-60")} />
            </li>
          );
        })}
      </ul>
    </Frame>
  );
}

/** A line through each day's total. */
export function LineChart({ points, show, label }: { points: Point[]; show: (v: number) => string; label: string }) {
  const known = points.flatMap((p, i) => (p.value === undefined ? [] : [{ x: ((i + 0.5) / points.length) * 100, value: p.value }]));
  if (!known.length) return null;
  const scale = lineScale(known.map((p) => p.value));
  const y = (v: number) => 100 - ((v - scale[0]) / (scale[2] - scale[0])) * 100;
  return (
    <Frame scale={scale} points={points} show={show} className="h-40">
      <div className="relative h-full">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden="true">
          <polyline points={known.map((p) => `${p.x},${y(p.value)}`).join(" ")} fill="none" stroke="var(--color-accent)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
        <ul className="relative flex h-full" aria-label={label}>
          {points.map(({ day, value }, i) => {
            const text = `${shortDay(day)}: ${value === undefined ? "no numbers" : show(value)}`;
            const end = i === points.findLastIndex((p) => p.value !== undefined);
            return (
              <li key={day} data-tip={text} className="group relative h-full min-w-0 flex-1 hover:bg-white/[0.04]">
                <span className="sr-only">{text}</span>
                {value !== undefined && (
                  <span
                    aria-hidden="true"
                    className={cn("absolute left-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent-strong ring-2 ring-surface-2 group-hover:opacity-100", !end && "opacity-0")}
                    style={{ top: `${y(value)}%` }}
                  />
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </Frame>
  );
}

/** The same days, small and without a scale: just their shape. */
export function Spark({ points }: { points: Point[] }) {
  const top = Math.max(1, ...points.map((p) => p.value ?? 0));
  return (
    <div className="flex h-12 items-end gap-px border-b border-line-strong" aria-hidden="true">
      {points.map((p) => (
        <span key={p.day} className="flex h-full min-w-0 flex-1 items-end">
          <Bar value={p.value} top={top} className="rounded-t-[2px]" />
        </span>
      ))}
    </div>
  );
}

function Bar({ value, top, className }: { value: number | undefined; top: number; className: string }) {
  if (!value || value < 0) return null;
  return <span aria-hidden="true" className={cn("w-full bg-accent transition-colors", className)} style={{ height: `max(2px, ${(value / top) * 100}%)` }} />;
}
