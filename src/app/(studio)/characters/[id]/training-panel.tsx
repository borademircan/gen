"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatUsd } from "@/lib/pricing";
import { IconButton, Notice, Panel, Select, Spinner, StatusDot } from "@/components/ui";

type Props = {
  id: string;
  name: string;
  photoCount: number;
  minPhotos: number;
  /** Steps on offer and their cost in micro-dollars; empty when no training model is set up. */
  options: { steps: number; costMicros: number }[];
  trained: { at: string; triggerWord: string } | null;
  latest: { status: string; error: string | null } | null;
  /** What the person is; written after the trigger word in prompts. */
  subject: string | null;
};

const SUBJECT_OPTIONS = ["woman", "man", "person"];

export function TrainingPanel({ id, name, photoCount, minPhotos, options, trained, latest, subject: initialSubject }: Props) {
  const router = useRouter();
  const [subject, setSubject] = useState(initialSubject ?? "");
  const [subjectSaved, setSubjectSaved] = useState(false);
  const [steps, setSteps] = useState(options.find((o) => o.steps === 1000)?.steps ?? options[0]?.steps ?? 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = latest && ["queued", "running", "finalizing"].includes(latest.status);
  const cost = options.find((o) => o.steps === steps)?.costMicros ?? 0;

  async function train() {
    const again = trained ? " It replaces the current weights." : "";
    if (!window.confirm(`Train ${name} for ${steps} steps? This costs about ${formatUsd(cost)}.${again}`)) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/characters/${id}/train`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ steps }),
    });
    setBusy(false);
    if (res.ok) router.refresh();
    else setError((await res.json().catch(() => ({}))).error ?? "Couldn't start training");
  }

  async function saveSubject(value: string) {
    setSubject(value);
    setSubjectSaved(false);
    setError(null);
    const res = await fetch(`/api/characters/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subject: value || null }),
    });
    if (res.ok) setSubjectSaved(true);
    else setError((await res.json().catch(() => ({}))).error ?? "Couldn't save");
  }

  return (
    <Panel title="Trained likeness (LoRA)" bodyClassName="space-y-4">
      <div className="max-w-3xl space-y-1.5 text-caption text-ink-muted">
        <p>
          Training teaches the image model {name}&apos;s face from all their photos, which usually keeps identity better than
          reference photos. It needs at least {minPhotos} photos and takes a few minutes.
        </p>
        <p>
          For the best likeness, most photos should be head-and-shoulders close-ups from different angles, with different
          expressions and light. Full-length shots where the face is small teach the hair and clothes more than the face.
        </p>
      </div>

      {running ? (
        <p role="status" className="flex items-center gap-2 text-body text-warning">
          <Spinner className="size-4" />
          Training… ({latest!.status}). This page updates when it&apos;s done.
        </p>
      ) : trained ? (
        <p className="flex items-center gap-2 text-body text-success">
          <StatusDot tone="success" glow />
          Trained {new Date(trained.at).toLocaleString()}. Images of {name} now use it (model &ldquo;FLUX + character LoRA&rdquo;).
        </p>
      ) : (
        <p className="text-body text-ink-muted">Not trained yet.</p>
      )}
      <label className="flex flex-wrap items-center gap-2 text-body text-ink-soft">
        {name} is a
        <Select value={subject} onChange={(e) => saveSubject(e.target.value)} aria-label="What the person is" className="w-40">
          <option value="">(not set)</option>
          {SUBJECT_OPTIONS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </Select>
        <span className="text-caption text-ink-faint">{subjectSaved ? "Saved." : "Prompts start “photo of <trigger word> <this>”, which helps keep the face."}</span>
      </label>

      {latest?.status === "failed" && !running && <p className="text-body text-danger">Last training failed: {latest.error}</p>}

      {!running && options.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Select value={steps} onChange={(e) => setSteps(Number(e.target.value))} aria-label="Training steps" className="w-auto min-w-64 font-mono tabular-nums">
            {options.map((o) => (
              <option key={o.steps} value={o.steps}>
                {o.steps} steps · ≈ {formatUsd(o.costMicros)}
                {o.steps === 1000 ? " (recommended)" : o.steps >= 2000 ? " (stronger likeness)" : ""}
              </option>
            ))}
          </Select>
          <IconButton
            icon="sparkles"
            variant="flare"
            label={busy ? "Starting…" : trained ? "Train again" : "Train"}
            busy={busy}
            onClick={train}
            disabled={busy || photoCount < minPhotos}
          />
          {photoCount < minPhotos && (
            <span className="text-caption text-warning">
              Add {minPhotos - photoCount} more photo{minPhotos - photoCount === 1 ? "" : "s"} first.
            </span>
          )}
        </div>
      )}
      {options.length === 0 && <p className="text-caption text-ink-faint">No training model is set up. Add a fal key on the Keys page.</p>}
      {error && <Notice tone="danger">{error}</Notice>}
    </Panel>
  );
}
