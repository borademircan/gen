"use client";

import { useSyncExternalStore } from "react";
import type { GenerationView } from "@/lib/generations";
import { Spinner } from "@/components/ui";

type Job = Pick<GenerationView, "status" | "kind" | "createdAt" | "typicalS" | "inputs">;
type Progress = { stage?: "queued" | "running"; position?: number };

// A clock that ticks once a second, shared by every job on the page.
const subscribeClock = (tick: () => void) => {
  const t = window.setInterval(tick, 1000);
  return () => window.clearInterval(t);
};
const nowSeconds = () => Math.floor(Date.now() / 1000);

function clock(s: number) {
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

function about(s: number) {
  return s < 90 ? `about ${Math.max(10, Math.round(s / 10) * 10)} s` : `about ${Math.round(s / 60)} min`;
}

const WHAT: Partial<Record<GenerationView["kind"], string>> = { lipsync: "talking clip", tts: "voice", train: "likeness", llm: "text" };

/**
 * A job that's still being made: what it's waiting on (its voice track, the provider's queue and its
 * place in it, or the making itself), how long it has been, and a bar measured against how long this
 * model usually takes. Past that, the bar just pulses and says it's slower than usual.
 */
export function JobProgress({ g }: { g: Job }) {
  const now = useSyncExternalStore(subscribeClock, nowSeconds, () => 0);
  const what = WHAT[g.kind] ?? g.kind;
  const p = (g.inputs.providerProgress ?? {}) as Progress;
  const label =
    g.status === "queued"
      ? g.kind === "lipsync"
        ? "Making the voice"
        : "Queued"
      : g.status === "finalizing"
        ? "Saving"
        : p.stage === "queued"
          ? typeof p.position === "number"
            ? `In the provider's queue · ${p.position + 1} in line`
            : "In the provider's queue"
          : `Generating ${what}`;

  const elapsed = now ? Math.max(0, now - Math.floor(Date.parse(g.createdAt) / 1000)) : null;
  const typical = g.typicalS && g.typicalS > 0 ? g.typicalS : null;
  const late = elapsed != null && typical != null && elapsed > typical;
  const share = elapsed != null && typical != null && !late ? Math.min(0.95, elapsed / typical) : null;

  return (
    <span role="status" className="flex w-full max-w-[220px] flex-col items-center gap-2 px-4 text-center text-caption text-ink-muted">
      <Spinner className="size-5 text-accent-strong" />
      <span className="text-ink-soft">{label}…</span>
      {elapsed != null && (
        <>
          <span aria-hidden="true" className="relative h-1 w-full overflow-hidden rounded-full bg-white/8">
            {share != null ? (
              <span className="absolute inset-y-0 left-0 rounded-full bg-brand-mist transition-[width] duration-1000 ease-linear" style={{ width: `${Math.max(3, share * 100)}%` }} />
            ) : (
              <span className="absolute inset-0 animate-pulse rounded-full bg-brand-mist/50" />
            )}
          </span>
          <span className="font-mono text-micro tabular-nums text-ink-faint">
            {clock(elapsed)}
            {typical != null && (late ? ` · slower than usual (${about(typical)})` : ` · usually ${about(typical)}`)}
          </span>
        </>
      )}
    </span>
  );
}
