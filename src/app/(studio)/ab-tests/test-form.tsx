"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Field, Icon, IconButton, Input, Notice, Select, Textarea } from "@/components/ui";
import { DEFAULT_READ_HOURS, metricOf, metricsFor, type AbKind, type AbPlatform, type Better } from "@/lib/ab-tests-shared";

export type EpisodeOption = { id: string; label: string; series: string; publishOn: string | null };
type Pair = { episodeA: string; episodeB: string };
export type TestFormValues = {
  id?: string;
  name: string;
  question: string;
  platform: AbPlatform;
  kind: AbKind;
  aLabel: string;
  bLabel: string;
  metric: string;
  better: Better;
  readAfterHours: number;
  pairs: Pair[];
  locked?: boolean;
};

const BLANK: TestFormValues = { name: "", question: "", platform: "instagram", kind: "pairs", aLabel: "", bLabel: "", metric: "views", better: "higher", readAfterHours: 168, pairs: [{ episodeA: "", episodeB: "" }] };

/** Creates a test, or changes one (`initial` with its id). The deciding number is fixed once a post is out. */
export function TestForm({ episodes, initial }: { episodes: EpisodeOption[]; initial?: TestFormValues }) {
  const router = useRouter();
  const [f, setF] = useState<TestFormValues>(initial ?? BLANK);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof TestFormValues>(k: K, v: TestFormValues[K]) => setF((x) => ({ ...x, [k]: v }));
  const editing = Boolean(f.id);
  const trial = f.kind === "trial";

  const setKind = (kind: AbKind) =>
    setF((x) => ({ ...x, kind, platform: kind === "trial" ? "instagram" : x.platform, readAfterHours: DEFAULT_READ_HOURS[kind], pairs: x.pairs.map((p) => ({ episodeA: p.episodeA, episodeB: kind === "trial" ? p.episodeA : p.episodeB })) }));
  const setMetric = (metric: string) => setF((x) => ({ ...x, metric, better: metricOf(metric)?.better ?? x.better }));
  const setPair = (i: number, side: keyof Pair, id: string) =>
    setF((x) => ({ ...x, pairs: x.pairs.map((p, j) => (j !== i ? p : { ...p, [side]: id, ...(trial ? { episodeA: id, episodeB: id } : {}) })) }));

  const save = async () => {
    setBusy(true);
    setError(null);
    const body = {
      name: f.name,
      question: f.question,
      aLabel: f.aLabel,
      bLabel: f.bLabel,
      ...(f.locked ? {} : { metric: f.metric, better: f.better, readAfterHours: f.readAfterHours }),
      ...(editing ? {} : { platform: f.platform, kind: f.kind }),
      pairs: f.pairs.filter((p) => p.episodeA).map((p) => ({ episodeA: p.episodeA, ...(trial ? {} : { episodeB: p.episodeB }) })),
    };
    const res = await fetch(editing ? `/api/ab-tests/${f.id}` : "/api/ab-tests", { method: editing ? "PATCH" : "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const d = (await res?.json().catch(() => null)) as { test?: { id: string }; error?: string } | null;
    setBusy(false);
    if (!d?.test) return setError(d?.error ?? "Couldn't save the test. Try again.");
    router.push(`/ab-tests/${d.test.id}`);
    router.refresh();
  };

  const episodePicker = (value: string, onChange: (id: string) => void, label: string) => (
    <Select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      <option value="">Pick an episode…</option>
      {episodes.map((e) => (
        <option key={e.id} value={e.id}>
          {e.series} · {e.label}
          {e.publishOn ? ` · ${e.publishOn}` : ""}
        </option>
      ))}
    </Select>
  );

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name">
          <Input value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="Opening text on Reels" required maxLength={120} />
        </Field>
        <Field label="Kind" hint={editing ? "Fixed once the test is made" : trial ? "One episode, two Instagram trial reels, read after 72 hours" : "Different episodes, one gets A and the other B, read on day 7"}>
          <Select value={f.kind} onChange={(e) => setKind(e.target.value as AbKind)} disabled={editing}>
            <option value="pairs">Matched pairs</option>
            <option value="trial">Same episode, two versions (trial reels)</option>
          </Select>
        </Field>
      </div>
      <Field label="The question">
        <Textarea value={f.question} onChange={(e) => set("question", e.target.value)} placeholder="Does opening text on the first frame keep more people watching?" rows={2} maxLength={500} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="A is">
          <Input value={f.aLabel} onChange={(e) => set("aLabel", e.target.value)} placeholder="With opening text" required maxLength={200} />
        </Field>
        <Field label="B is">
          <Input value={f.bLabel} onChange={(e) => set("bLabel", e.target.value)} placeholder="Without opening text" required maxLength={200} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Platform" hint={trial ? "Trials are Instagram trial reels" : undefined}>
          <Select value={f.platform} onChange={(e) => setF((x) => ({ ...x, platform: e.target.value as AbPlatform, metric: metricsFor(e.target.value as AbPlatform).some((m) => m.key === x.metric) ? x.metric : "views" }))} disabled={editing || trial}>
            <option value="instagram">Instagram</option>
            <option value="linkedin">LinkedIn</option>
          </Select>
        </Field>
        <Field label="Decided by" hint={f.locked ? "Fixed: the test's first post is out" : undefined}>
          <Select value={f.metric} onChange={(e) => setMetric(e.target.value)} disabled={f.locked}>
            {metricsFor(f.platform).map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Wins when it's">
          <Select value={f.better} onChange={(e) => set("better", e.target.value as Better)} disabled={f.locked}>
            <option value="higher">Higher</option>
            <option value="lower">Lower</option>
          </Select>
        </Field>
      </div>
      <Field label="Read each side after" hint={f.locked ? "Fixed: the test's first post is out" : "Both sides are read at the same age"}>
        <Select value={String(f.readAfterHours)} onChange={(e) => set("readAfterHours", Number(e.target.value))} disabled={f.locked}>
          {[24, 48, 72, 120, 168, 336].map((h) => (
            <option key={h} value={h}>
              {h % 24 === 0 ? `${h / 24} day${h === 24 ? "" : "s"}` : `${h} hours`} ({h} hours)
            </option>
          ))}
        </Select>
      </Field>

      <div className="space-y-2">
        <p className="text-caption font-medium text-ink-soft">{trial ? "Episodes (each gets versions A and B)" : "Pairs"}</p>
        <ol className="space-y-2">
          {f.pairs.map((p, i) => (
            <li key={i} className="flex flex-col gap-2 rounded-control border border-line p-2.5 sm:flex-row sm:items-center">
              <span className="w-14 shrink-0 text-caption text-ink-muted">{trial ? `Episode ${i + 1}` : `Pair ${i + 1}`}</span>
              <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
                {episodePicker(p.episodeA, (id) => setPair(i, "episodeA", id), trial ? `Episode ${i + 1}` : `Pair ${i + 1}, gets A`)}
                {!trial && episodePicker(p.episodeB, (id) => setPair(i, "episodeB", id), `Pair ${i + 1}, gets B`)}
              </div>
              <IconButton icon="trash" label="Remove this pair" variant="ghost" size="sm" onClick={() => setF((x) => ({ ...x, pairs: x.pairs.filter((_, j) => j !== i) }))} />
            </li>
          ))}
        </ol>
        <Button type="button" variant="ghost" size="sm" onClick={() => setF((x) => ({ ...x, pairs: [...x.pairs, { episodeA: "", episodeB: "" }] }))}>
          <Icon name="plus" className="size-4" /> {trial ? "Add an episode" : "Add a pair"}
        </Button>
        <p className="text-caption text-ink-muted">
          {trial ? "3 trial episodes can show a leaning winner, never a clear one." : "8 pairs (or 6) give a verdict: 7 of 8 wins (or all 6) is a clear winner. Other counts show the wins only."}
        </p>
      </div>

      {error && <Notice tone="danger">{error}</Notice>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={() => router.back()}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={busy}>
          {editing ? "Save changes" : "Make the test"}
        </Button>
      </div>
    </form>
  );
}
