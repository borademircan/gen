// Instagram's numbers as Gen keeps them. Pure.

/**
 * A number as kept: average watch time from milliseconds to seconds; the skip rate as a percentage
 * (Meta's docs call it a percentage without saying how it's written, so a share of 1 is turned into one).
 */
export function igValue(key: string, v: number | undefined): number | null {
  if (v === undefined || !Number.isFinite(v)) return null;
  if (key === "avgWatchS") return Math.round(v / 100) / 10;
  if (key === "skipRate") return Math.round((v > 0 && v <= 1 ? v * 100 : v) * 10) / 10;
  return v;
}
