// A/B tests: two versions of a post on Instagram or LinkedIn, each side read at the same age, and
// which one won. Pure (no server imports): the pages, the API, the worker and the Assistant use it.
//
// Two kinds of test:
// - "trial": one episode, two versions (Instagram trial reels A and B), read after 72 hours.
// - "pairs": matched pairs of episodes, one gets A and the other B, read on day 7; wins are counted
//   across all pairs.

export const AB_PLATFORMS = ["instagram", "linkedin"] as const;
export type AbPlatform = (typeof AB_PLATFORMS)[number];
export const AB_KINDS = ["trial", "pairs"] as const;
export type AbKind = (typeof AB_KINDS)[number];
export type AbSide = "A" | "B";
export type Better = "higher" | "lower";

/** A number a side can be judged on. `pct`: a percentage (0–100). */
export type AbMetric = { key: string; label: string; platforms: AbPlatform[]; better: Better; pct?: boolean; unit?: string };

export const AB_METRICS: AbMetric[] = [
  { key: "views", label: "Views", platforms: ["instagram", "linkedin"], better: "higher" },
  { key: "reached", label: "Accounts reached", platforms: ["instagram", "linkedin"], better: "higher" },
  { key: "likes", label: "Likes (reactions on LinkedIn)", platforms: ["instagram", "linkedin"], better: "higher" },
  { key: "comments", label: "Comments", platforms: ["instagram", "linkedin"], better: "higher" },
  { key: "shares", label: "Shares (reposts on LinkedIn)", platforms: ["instagram", "linkedin"], better: "higher" },
  { key: "saves", label: "Saves", platforms: ["instagram", "linkedin"], better: "higher" },
  { key: "interactions", label: "Interactions", platforms: ["instagram"], better: "higher" },
  { key: "reposts", label: "Reposts", platforms: ["instagram"], better: "higher" },
  { key: "avgWatchS", label: "Average watch time", platforms: ["instagram"], better: "higher", unit: "s" },
  { key: "skipRate", label: "Skip rate (Reels)", platforms: ["instagram"], better: "lower", pct: true },
  { key: "sends", label: "Sends", platforms: ["linkedin"], better: "higher" },
  { key: "linkClicks", label: "Link clicks", platforms: ["linkedin"], better: "higher" },
];

export const metricsFor = (platform: AbPlatform) => AB_METRICS.filter((m) => m.platforms.includes(platform));
export const metricOf = (key: string) => AB_METRICS.find((m) => m.key === key);

/** The read age each kind uses unless the test says otherwise: 72 hours for trials, day 7 for pairs. */
export const DEFAULT_READ_HOURS: Record<AbKind, number> = { trial: 72, pairs: 168 };
/** A trial version with fewer views than this after 72 hours doesn't count. */
export const MIN_TRIAL_VIEWS = 200;
/** Skip rate: a win must be by at least this many percentage points. */
export const SKIP_MARGIN = 10;

/** One side's numbers at its read age. A number that couldn't be had is null, never 0. */
export type AbSnapshot = Record<string, number | null>;

/** One pair as the result is worked out from it: each side's snapshot (null: not read yet). */
export type AbPairInput = { a: AbSnapshot | null; b: AbSnapshot | null };

export type PairOutcome =
  | { counted: false; reason: "pending" | "missing" | "few-views" }
  | { counted: true; winner: AbSide | null; a: number; b: number };

export type Verdict = "clear" | "leaning" | "tie" | "none";

export type AbOutcome = {
  pairs: PairOutcome[];
  /** Pairs that counted (both sides read, with the number, and enough views for a trial). */
  counted: number;
  /** Pairs not read yet. */
  pending: number;
  wins: { A: number; B: number };
  /** The verdict, once every pair is read; "none" for a number of pairs the rules don't cover. */
  verdict: Verdict;
  winner: AbSide | null;
  /** All pairs read (the verdict is final). */
  final: boolean;
};

/** One pair: whether it counts, and which side won it. */
export function pairOutcome(p: AbPairInput, t: { kind: AbKind; metric: string; better: Better }): PairOutcome {
  if (!p.a || !p.b) return { counted: false, reason: "pending" };
  const a = p.a[t.metric];
  const b = p.b[t.metric];
  if (a === null || a === undefined || b === null || b === undefined) return { counted: false, reason: "missing" };
  if (t.kind === "trial") {
    const va = p.a.views;
    const vb = p.b.views;
    // Without the views, the 200-view rule can't be checked: it doesn't count.
    if (va === null || va === undefined || vb === null || vb === undefined) return { counted: false, reason: "missing" };
    if (va < MIN_TRIAL_VIEWS || vb < MIN_TRIAL_VIEWS) return { counted: false, reason: "few-views" };
  }
  let winner: AbSide | null = a === b ? null : (t.better === "higher" ? a > b : a < b) ? "A" : "B";
  // Skip rate: a win by fewer than 10 percentage points isn't a win.
  if (winner && t.metric === "skipRate" && Math.abs(a - b) < SKIP_MARGIN) winner = null;
  return { counted: true, winner, a, b };
}

/**
 * The verdict from the wins, by the number of pairs that counted:
 * 8 pairs: 7 or 8 wins is clear, 6 is leaning, anything else a tie. 6 pairs: 6 is clear, 5 leaning.
 * 3 trial episodes: never clear; leaning only if the same version won all 3. Any other number: no verdict.
 */
export function verdictOf(kind: AbKind, counted: number, wins: { A: number; B: number }): { verdict: Verdict; winner: AbSide | null } {
  const top: AbSide = wins.A >= wins.B ? "A" : "B";
  const best = Math.max(wins.A, wins.B);
  const lead = wins.A === wins.B ? null : top;
  if (counted === 8) return best >= 7 ? { verdict: "clear", winner: lead } : best === 6 ? { verdict: "leaning", winner: lead } : { verdict: "tie", winner: null };
  if (counted === 6) return best === 6 ? { verdict: "clear", winner: lead } : best === 5 ? { verdict: "leaning", winner: lead } : { verdict: "tie", winner: null };
  if (counted === 3 && kind === "trial") return best === 3 ? { verdict: "leaning", winner: lead } : { verdict: "tie", winner: null };
  return { verdict: "none", winner: null };
}

/** The whole test's result. The verdict waits until every pair is read. */
export function abOutcome(pairs: AbPairInput[], t: { kind: AbKind; metric: string; better: Better }): AbOutcome {
  const outs = pairs.map((p) => pairOutcome(p, t));
  const counted = outs.filter((o) => o.counted).length;
  const pending = outs.filter((o) => !o.counted && o.reason === "pending").length;
  const wins = { A: 0, B: 0 };
  for (const o of outs) if (o.counted && o.winner) wins[o.winner]++;
  const final = pending === 0 && pairs.length > 0;
  const v = final ? verdictOf(t.kind, counted, wins) : { verdict: "none" as Verdict, winner: null };
  return { pairs: outs, counted, pending, wins, verdict: v.verdict, winner: v.winner, final };
}

export const VERDICT_LABEL: Record<Verdict, string> = { clear: "Clear winner", leaning: "Leaning", tie: "Tie", none: "No verdict" };

/** A number as shown: missing is "—", never 0. */
export function showValue(v: number | null | undefined, metric?: string): string {
  if (v === null || v === undefined) return "—";
  const m = metric ? metricOf(metric) : undefined;
  if (m?.pct) return `${Math.round(v * 10) / 10}%`;
  if (m?.unit === "s") return `${Math.round(v * 10) / 10} s`;
  return Math.round(v).toLocaleString("en-US");
}

/** The test's short label, as on the calendar: "Test 1 · A". */
export const abBadge = (testNumber: number, side: AbSide) => `Test ${testNumber} · ${side}`;

/**
 * Numbers typed in for one side: only missing ones are filled (a number read at the read age is never
 * written over), each listed as typed in. Returns the new snapshot, or which numbers were refused.
 */
export function fillMissing(
  current: AbSnapshot | null,
  values: Record<string, number | null>,
  keys: string[],
  manual: string[] = [],
): { metrics: AbSnapshot; manual: string[]; filled: string[]; refused: string[] } {
  const now: AbSnapshot = { ...Object.fromEntries(keys.map((k) => [k, null])), ...(current ?? {}) };
  const given = Object.entries(values).filter(([, v]) => v !== null);
  const refused = given.filter(([k]) => now[k] !== null && now[k] !== undefined).map(([k]) => k);
  const filled = given.filter(([k]) => now[k] === null || now[k] === undefined);
  return { metrics: { ...now, ...Object.fromEntries(filled) }, manual: [...new Set([...manual, ...filled.map(([k]) => k)])], filled: filled.map(([k]) => k), refused };
}
