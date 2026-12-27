import { describe, expect, it } from "vitest";
import { abOutcome, fillMissing, pairOutcome, showValue, verdictOf, type AbPairInput } from "./ab-tests-shared";

const pairs = (t: { kind: "trial" | "pairs"; metric: string; better: "higher" | "lower" }) => t;
const views = pairs({ kind: "pairs", metric: "views", better: "higher" });
/** n pairs where A wins `aWins` of them on views. */
const make = (n: number, aWins: number): AbPairInput[] => Array.from({ length: n }, (_, i) => ({ a: { views: i < aWins ? 500 : 100 }, b: { views: 300 } }));

describe("A/B verdicts", () => {
  it("8 pairs: 7 or 8 wins is clear, 6 leaning, anything else a tie", () => {
    expect(abOutcome(make(8, 8), views)).toMatchObject({ verdict: "clear", winner: "A", counted: 8, wins: { A: 8, B: 0 } });
    expect(abOutcome(make(8, 7), views)).toMatchObject({ verdict: "clear", winner: "A" });
    expect(abOutcome(make(8, 6), views)).toMatchObject({ verdict: "leaning", winner: "A" });
    expect(abOutcome(make(8, 5), views)).toMatchObject({ verdict: "tie", winner: null });
    expect(abOutcome(make(8, 1), views)).toMatchObject({ verdict: "clear", winner: "B", wins: { A: 1, B: 7 } });
  });
  it("6 pairs: 6 is clear, 5 leaning", () => {
    expect(abOutcome(make(6, 6), views).verdict).toBe("clear");
    expect(abOutcome(make(6, 5), views).verdict).toBe("leaning");
    expect(abOutcome(make(6, 4), views).verdict).toBe("tie");
  });
  it("3 trial episodes: never clear, leaning only when the same version wins all 3", () => {
    const trial = { kind: "trial" as const, metric: "views", better: "higher" as const };
    const three = (aWins: number): AbPairInput[] => Array.from({ length: 3 }, (_, i) => ({ a: { views: i < aWins ? 900 : 300 }, b: { views: 500 } }));
    expect(abOutcome(three(3), trial)).toMatchObject({ verdict: "leaning", winner: "A" });
    expect(abOutcome(three(2), trial)).toMatchObject({ verdict: "tie", winner: null });
    expect(abOutcome(three(0), trial)).toMatchObject({ verdict: "leaning", winner: "B" });
  });
  it("any other number of pairs: the wins, without a verdict", () => {
    expect(abOutcome(make(5, 5), views)).toMatchObject({ verdict: "none", winner: null, wins: { A: 5, B: 0 }, counted: 5 });
    expect(abOutcome(make(3, 3), views).verdict).toBe("none");
    expect(verdictOf("pairs", 7, { A: 7, B: 0 }).verdict).toBe("none");
  });
  it("waits for every pair before the verdict", () => {
    const p = make(8, 8);
    p[7] = { a: { views: 400 }, b: null };
    expect(abOutcome(p, views)).toMatchObject({ final: false, pending: 1, verdict: "none", counted: 7, wins: { A: 7, B: 0 } });
  });
});

describe("lower is better", () => {
  it("the side with the lower number wins", () => {
    expect(pairOutcome({ a: { views: 900, skipRate: 30 }, b: { views: 900, skipRate: 55 } }, { kind: "pairs", metric: "skipRate", better: "lower" })).toMatchObject({ counted: true, winner: "A" });
  });
  it("skip rate: a win must be by at least 10 percentage points", () => {
    const t = { kind: "pairs" as const, metric: "skipRate", better: "lower" as const };
    expect(pairOutcome({ a: { skipRate: 41 }, b: { skipRate: 50 } }, t)).toMatchObject({ counted: true, winner: null });
    expect(pairOutcome({ a: { skipRate: 40 }, b: { skipRate: 50 } }, t)).toMatchObject({ counted: true, winner: "A" });
  });
  it("other lower-is-better numbers need no margin", () => {
    expect(pairOutcome({ a: { views: 2 }, b: { views: 3 } }, { kind: "pairs", metric: "views", better: "lower" })).toMatchObject({ winner: "A" });
  });
});

describe("pairs that don't count", () => {
  it("a missing number on either side (null, not 0)", () => {
    const o = abOutcome([{ a: { views: null }, b: { views: 300 } }, { a: { views: 0 }, b: { views: 300 } }], views);
    expect(o.pairs[0]).toEqual({ counted: false, reason: "missing" });
    expect(o.pairs[1]).toMatchObject({ counted: true, winner: "B" });
    expect(o.counted).toBe(1);
  });
  it("a trial version under 200 views after 72 hours", () => {
    const t = { kind: "trial" as const, metric: "likes", better: "higher" as const };
    expect(pairOutcome({ a: { views: 199, likes: 50 }, b: { views: 900, likes: 10 } }, t)).toEqual({ counted: false, reason: "few-views" });
    expect(pairOutcome({ a: { views: 200, likes: 50 }, b: { views: 900, likes: 10 } }, t)).toMatchObject({ counted: true, winner: "A" });
    // Without the views, the rule can't be checked.
    expect(pairOutcome({ a: { views: null, likes: 50 }, b: { views: 900, likes: 10 } }, t)).toEqual({ counted: false, reason: "missing" });
  });
  it("shows missing as a dash, never 0", () => {
    expect(showValue(null)).toBe("—");
    expect(showValue(0)).toBe("0");
    expect(showValue(37.25, "skipRate")).toBe("37.3%");
  });
});

describe("typing numbers in", () => {
  const keys = ["views", "likes", "skipRate"];
  it("fills only missing numbers and marks them typed in", () => {
    const f = fillMissing({ views: 900, likes: null, skipRate: null }, { likes: 40 }, keys);
    expect(f.metrics).toEqual({ views: 900, likes: 40, skipRate: null });
    expect(f.manual).toEqual(["likes"]);
    expect(f.refused).toEqual([]);
  });
  it("never writes over a number read at the read age", () => {
    const f = fillMissing({ views: 900, likes: null, skipRate: null }, { views: 5, likes: 1 }, keys);
    expect(f.refused).toEqual(["views"]);
    expect(f.metrics.views).toBe(900);
  });
  it("a side with no snapshot (its post didn't go out from Gen) starts from all missing", () => {
    const f = fillMissing(null, { views: 300 }, keys);
    expect(f.metrics).toEqual({ views: 300, likes: null, skipRate: null });
  });
  it("keeps the earlier typed-in list", () => {
    expect(fillMissing({ views: 1, likes: null, skipRate: null }, { likes: 2 }, keys, ["views"]).manual).toEqual(["views", "likes"]);
  });
});
