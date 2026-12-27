import { cn } from "@/components/ui";
import { metricOf, VERDICT_LABEL, type AbOutcome } from "@/lib/ab-tests-shared";

/** "A 5 · B 1 · 6 of 8 pairs counted · Leaning A", or what's still to read. */
export function ResultLine({ outcome, pairs, metric }: { outcome: AbOutcome; pairs: number; metric: string }) {
  const label = metricOf(metric)?.label ?? metric;
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-ink-muted">
      <span>
        By {label.toLowerCase()}: A {outcome.wins.A} · B {outcome.wins.B}
      </span>
      <span>
        · {outcome.counted} of {pairs} {pairs === 1 ? "pair" : "pairs"} counted
      </span>
      {outcome.final ? (
        <span className={cn("rounded-full px-2 font-medium", outcome.verdict === "clear" ? "bg-success/15 text-success" : outcome.verdict === "leaning" ? "bg-warning/15 text-warning" : "bg-surface-3 text-ink-soft")}>
          {VERDICT_LABEL[outcome.verdict]}
          {outcome.winner ? `: ${outcome.winner}` : ""}
        </span>
      ) : (
        <span>· {outcome.pending} to read</span>
      )}
    </p>
  );
}
