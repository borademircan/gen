"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge, Button, Icon, Input, Notice, cn } from "@/components/ui";
import type { AbPairView, AbResultView, AbTestView } from "@/lib/ab-tests";
import { metricOf, metricsFor, MIN_TRIAL_VIEWS, showValue, VERDICT_LABEL, type AbSide, type PairOutcome } from "@/lib/ab-tests-shared";
import { ResultLine } from "../result-line";
import { TestForm, type EpisodeOption } from "../test-form";

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const hours = (h: number) => (h % 24 === 0 ? `day ${h / 24}` : `${h} hours`);

/** One test: what it asks, its verdict so far, and each pair's two sides with their numbers. */
export function TestView({ test: initial, episodes }: { test: AbTestView; episodes: EpisodeOption[] }) {
  const router = useRouter();
  const [test, setTest] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const t = test;
  const decider = metricOf(t.metric);

  const remove = async () => {
    if (!confirm(`Delete “${t.name}”? Its pairs and numbers go too; the posts and episodes stay.`)) return;
    const res = await fetch(`/api/ab-tests/${t.id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) return setError("Couldn't delete the test. Try again.");
    router.push("/ab-tests");
    router.refresh();
  };

  if (editing)
    return (
      <TestForm
        episodes={episodes}
        initial={{
          id: t.id,
          name: t.name,
          question: t.question,
          platform: t.platform,
          kind: t.kind,
          aLabel: t.aLabel,
          bLabel: t.bLabel,
          metric: t.metric,
          better: t.better,
          readAfterHours: t.readAfterHours,
          locked: t.locked,
          pairs: t.pairs.map((p) => ({ episodeA: p.a.episodeId ?? "", episodeB: p.b.episodeId ?? "" })),
        }}
      />
    );

  return (
    <div className="space-y-5">
      <div className="space-y-2 rounded-card border border-line bg-surface-2/60 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge>{`Test ${t.number}`}</Badge>
          <span className="text-caption text-ink-muted">
            {t.platform === "instagram" ? "Instagram" : "LinkedIn"} · {t.kind === "trial" ? "trial reels, same episode" : "matched pairs"} · read at {hours(t.readAfterHours)}
          </span>
        </div>
        {t.question && <p className="text-body text-ink">{t.question}</p>}
        <dl className="grid gap-1 text-caption sm:grid-cols-2">
          <div>
            <dt className="inline font-semibold text-ink">A </dt>
            <dd className="inline text-ink-soft">{t.aLabel}</dd>
          </div>
          <div>
            <dt className="inline font-semibold text-ink">B </dt>
            <dd className="inline text-ink-soft">{t.bLabel}</dd>
          </div>
          <div className="sm:col-span-2 text-ink-muted">
            Decided by {decider?.label.toLowerCase() ?? t.metric}, {t.better} wins{t.metric === "skipRate" ? " by at least 10 points" : ""}
            {t.locked ? " · fixed (the first post is out)" : ""}
          </div>
        </dl>
        <ResultLine outcome={t.outcome} pairs={t.pairs.length} metric={t.metric} />
        {t.outcome.final && t.outcome.winner && (
          <Notice tone="success" title={`${VERDICT_LABEL[t.outcome.verdict]}: ${t.outcome.winner} (${t.outcome.winner === "A" ? t.aLabel : t.bLabel})`}>
            {t.kind === "trial" ? "Share the winning version from the Instagram app." : "Use it for the next episodes."}
          </Notice>
        )}
        <div className="flex gap-2 pt-1">
          <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
            <Icon name="edit" className="size-4" /> Change
          </Button>
          <Button size="sm" variant="ghost" onClick={remove}>
            <Icon name="trash" className="size-4" /> Delete
          </Button>
        </div>
      </div>
      {error && <Notice tone="danger">{error}</Notice>}

      {t.pairs.length === 0 ? (
        <p className="text-body text-ink-muted">No pairs yet: change the test to pick its episodes.</p>
      ) : (
        <ol className="space-y-3">
          {t.pairs.map((p, i) => (
            <PairCard key={p.id} test={t} pair={p} outcome={t.outcome.pairs[i]} onTest={setTest} />
          ))}
        </ol>
      )}
    </div>
  );
}

function outcomeText(o: PairOutcome | undefined, trial: boolean): { text: string; tone: string } {
  if (!o) return { text: "", tone: "" };
  if (!o.counted)
    return o.reason === "pending"
      ? { text: "Not read yet", tone: "text-ink-muted" }
      : o.reason === "few-views"
        ? { text: `Doesn't count: under ${MIN_TRIAL_VIEWS} views`, tone: "text-warning" }
        : { text: trial ? "Doesn't count: a number (or the views) is missing" : "Doesn't count: a number is missing", tone: "text-warning" };
  return o.winner ? { text: `${o.winner} wins`, tone: "text-success" } : { text: "No win (too close)", tone: "text-ink-soft" };
}

function PairCard({ test, pair, outcome, onTest }: { test: AbTestView; pair: AbPairView; outcome: PairOutcome | undefined; onTest: (t: AbTestView) => void }) {
  const trial = test.kind === "trial";
  const o = outcomeText(outcome, trial);
  // A trial read: the winning version, to share from the Instagram app (Gen doesn't share it).
  const won = trial && outcome?.counted && outcome.winner ? pair.results[outcome.winner] : undefined;
  return (
    <li className="space-y-3 rounded-card border border-line p-3.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-caption font-medium text-ink-soft">{trial ? `Episode ${pair.position}: ${pair.a.title}` : `Pair ${pair.position}`}</p>
        <p className={cn("text-caption font-medium", o.tone)}>{o.text}</p>
      </div>
      {won?.url && outcome?.counted && outcome.winner && (
        <a href={won.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-control bg-success/10 px-3 py-2 text-caption text-success hover:underline">
          <Icon name="share" className="size-4" />
          Version {outcome.winner} won ({outcome.winner === "A" ? test.aLabel : test.bLabel}): open it, then share it to your followers from the Instagram app
        </a>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {(["A", "B"] as const).map((side) => (
          <SideCard key={side} test={test} pair={pair} side={side} result={pair.results[side]} onTest={onTest} />
        ))}
      </div>
    </li>
  );
}

function SideCard({ test, pair, side, result, onTest }: { test: AbTestView; pair: AbPairView; side: AbSide; result: AbResultView | undefined; onTest: (t: AbTestView) => void }) {
  const ep = side === "A" ? pair.a : pair.b;
  const [typing, setTyping] = useState(false);
  // The time the page was opened: whether this side is due.
  const [now] = useState(() => Date.now());
  const metrics = metricsFor(test.platform);
  const snap = result?.takenAt ? result.metrics : null;
  const missing = metrics.filter((m) => !snap || snap[m.key] === null || snap[m.key] === undefined);
  const overdue = result?.dueAt && new Date(result.dueAt).getTime() <= now;
  // Numbers can be typed in once the side is due (or when its post didn't go out from Gen).
  const canType = missing.length > 0 && (!result || Boolean(result.takenAt) || Boolean(overdue));
  const decider = snap?.[test.metric];

  return (
    <div className="space-y-2 rounded-control bg-white/[0.03] p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-caption font-semibold text-ink">
            {side} · {side === "A" ? test.aLabel : test.bLabel}
          </p>
          {test.kind !== "trial" &&
            (ep.episodeId ? (
              <Link href={`/calendar/episodes/${ep.episodeId}`} className="block truncate text-caption text-ink-muted hover:text-ink">
                {ep.title}
              </Link>
            ) : (
              <p className="truncate text-caption text-ink-muted">{ep.title}</p>
            ))}
        </div>
        {result?.url && (
          <a href={result.url} target="_blank" rel="noreferrer" className="shrink-0 text-caption text-accent hover:underline">
            Open post
          </a>
        )}
      </div>

      {!result ? (
        <p className="text-caption text-ink-muted">Not out yet. Gen starts its clock when the post goes out from Gen.</p>
      ) : !result.takenAt ? (
        <p className="text-caption text-ink-muted">
          Out {result.postedAt ? when(result.postedAt) : ""} · read {result.dueAt ? when(result.dueAt) : ""}
          {overdue && result.error ? ` · waiting: ${result.error}` : ""}
        </p>
      ) : (
        <>
          <p className="text-title font-semibold tabular-nums text-ink">
            {showValue(decider, test.metric)}
            <span className="ml-1.5 text-caption font-normal text-ink-muted">{metricOf(test.metric)?.label.toLowerCase()}</span>
            {result.manual.includes(test.metric) && <span className="ml-1.5 text-caption text-warning">typed in</span>}
          </p>
          <ul className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-caption">
            {metrics
              .filter((m) => m.key !== test.metric)
              .map((m) => (
                <li key={m.key} className="flex justify-between gap-2">
                  <span className="truncate text-ink-muted">{m.label.replace(/ \(.*\)$/, "")}</span>
                  <span className="tabular-nums text-ink-soft">
                    {showValue(snap?.[m.key], m.key)}
                    {result.manual.includes(m.key) ? "*" : ""}
                  </span>
                </li>
              ))}
          </ul>
          <p className="text-micro text-ink-faint">
            Read {when(result.takenAt)}
            {result.ageHours !== null ? ` at ${Math.round(result.ageHours)} h old` : ""}
            {result.manual.length ? " · * typed in" : ""}
            {result.error ? ` · ${result.error}` : ""}
          </p>
        </>
      )}

      {canType &&
        (typing ? (
          <TypeIn test={test} pair={pair} side={side} keys={missing.map((m) => m.key)} onDone={(t) => (setTyping(false), t && onTest(t))} />
        ) : (
          <Button size="sm" variant="ghost" onClick={() => setTyping(true)}>
            <Icon name="edit" className="size-4" /> Type in {missing.length === metrics.length ? "the numbers" : "missing numbers"}
          </Button>
        ))}
    </div>
  );
}

/** Missing numbers typed in for one side; each is marked as entered by hand. */
function TypeIn({ test, pair, side, keys, onDone }: { test: AbTestView; pair: AbPairView; side: AbSide; keys: string[]; onDone: (t: AbTestView | null) => void }) {
  const [vals, setVals] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const values = Object.fromEntries(
      Object.entries(vals)
        .filter(([, v]) => v.trim() !== "")
        .map(([k, v]) => [k, Number(v)]),
    );
    if (!Object.keys(values).length) return onDone(null);
    if (Object.values(values).some((v) => !Number.isFinite(v) || v < 0)) return setError("Numbers only, 0 or more");
    setBusy(true);
    const res = await fetch(`/api/ab-tests/${test.id}/results`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pairId: pair.id, side, values }) }).catch(() => null);
    const d = (await res?.json().catch(() => null)) as { test?: AbTestView; error?: string } | null;
    setBusy(false);
    if (!d?.test) return setError(d?.error ?? "Couldn't save the numbers. Try again.");
    onDone(d.test);
  };
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="grid grid-cols-2 gap-2">
        {keys.map((k) => {
          const m = metricOf(k)!;
          return (
            <label key={k} className="space-y-1">
              <span className={cn("block text-micro", k === test.metric ? "font-semibold text-ink" : "text-ink-muted")}>
                {m.label.replace(/ \(.*\)$/, "")}
                {m.pct ? " (%)" : m.unit ? ` (${m.unit})` : ""}
              </span>
              <Input inputMode="decimal" value={vals[k] ?? ""} onChange={(e) => setVals((v) => ({ ...v, [k]: e.target.value }))} placeholder="—" />
            </label>
          );
        })}
      </div>
      {error && <p className="text-caption text-danger">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" variant="primary" busy={busy}>
          Save
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => onDone(null)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
