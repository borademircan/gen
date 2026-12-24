import { cn } from "@/components/ui";

export type Point = { day: string; value: number | undefined };

export const shortDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** The next round number at or above the highest bar, so the scale reads easily. Even, so its half is whole. */
export function scaleTop(max: number): number {
  if (max <= 2) return 2;
  const ten = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 4, 6, 8, 10].map((k) => k * ten).find((v) => v >= max && v % 2 === 0) ?? 10 * ten;
}

/** One bar a day. A day without numbers stays empty, which isn't the same as zero. */
export function DayChart({ points, show, label }: { points: Point[]; show: (v: number) => string; label: string }) {
  const top = scaleTop(Math.max(0, ...points.map((p) => p.value ?? 0)));
  const ticks = [points[0], points[Math.floor((points.length - 1) / 2)], points[points.length - 1]];
  return (
    <div className="grid grid-cols-[auto_1fr] gap-x-3">
      <div className="flex h-56 flex-col justify-between text-right font-mono text-caption leading-none tabular-nums text-ink-muted" aria-hidden="true">
        {[top, top / 2, 0].map((v) => (
          <span key={v}>{show(v)}</span>
        ))}
      </div>
      <div className="relative h-56 py-1.5">
        <div className="absolute inset-x-0 inset-y-1.5 flex flex-col justify-between" aria-hidden="true">
          <span className="border-t border-line" />
          <span className="border-t border-line" />
          <span className="border-t border-line-strong" />
        </div>
        <ul className={cn("relative flex h-full items-end", points.length > 60 ? "gap-px" : "gap-0.5")} aria-label={label}>
          {points.map(({ day, value }) => {
            const text = `${shortDay(day)}: ${value === undefined ? "no numbers" : show(value)}`;
            return (
              <li key={day} data-tip={text} className="group flex h-full min-w-0 flex-1 items-end justify-center rounded-t-[4px] hover:bg-white/[0.04]">
                <span className="sr-only">{text}</span>
                <Bar value={value} top={top} className="max-w-6 rounded-t-[4px] group-hover:bg-accent-strong" />
              </li>
            );
          })}
        </ul>
      </div>
      <div className="col-start-2 mt-1.5 flex justify-between text-caption text-ink-muted" aria-hidden="true">
        {ticks.map((p) => (
          <span key={p.day}>{shortDay(p.day)}</span>
        ))}
      </div>
    </div>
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
