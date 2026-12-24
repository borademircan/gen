import type { DayMetrics } from "./shared";

// Sums over the days kept for an account, for the Analytics page and the assistant alike.

export type Day = { day: string; metrics: DayMetrics };

export const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);

export const latest = (days: Day[], key: keyof DayMetrics) => days.findLast((d) => d.metrics[key] !== undefined)?.metrics;

/** All days together, with the views YouTube hasn't put on a day yet. */
export function total(days: Day[], key: keyof DayMetrics): number | undefined {
  const known = days.flatMap((d) => d.metrics[key] ?? []);
  const late = key === "views" ? latest(days, "lateViews")?.lateViews : undefined;
  if (late !== undefined) known.push(late);
  return known.length ? known.reduce((a, b) => a + b, 0) : undefined;
}

/**
 * All followers at the end of each day. Platforms give today's total and who came and left each day, so the days before a
 * known total are worked out back from it, as far as they say who came.
 */
export function followerLine(days: Day[]): Map<string, number> {
  const by = new Map(days.map((d) => [d.day, d.metrics]));
  const line = new Map<string, number>();
  const first = days.find((d) => d.metrics.newFollowers !== undefined || d.metrics.followers !== undefined)?.day;
  const last = days.findLast((d) => d.metrics.followers !== undefined)?.day;
  if (!first || !last) return line;
  let total = 0;
  for (let day = last; day >= first; day = addDays(day, -1)) {
    const m = by.get(day);
    total = m?.followers ?? total;
    line.set(day, total);
    total -= (m?.newFollowers ?? 0) - (m?.lostFollowers ?? 0);
  }
  return line;
}
