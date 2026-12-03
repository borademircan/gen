"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatUsd } from "@/lib/pricing";

type Props = {
  id: string;
  name: string;
  photoCount: number;
  minPhotos: number;
  /** Steps on offer and their cost in micro-dollars; empty when no training model is set up. */
  options: { steps: number; costMicros: number }[];
  trained: { at: string; triggerWord: string } | null;
  latest: { status: string; error: string | null } | null;
};

export function TrainingPanel({ id, name, photoCount, minPhotos, options, trained, latest }: Props) {
  const router = useRouter();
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

  return (
    <section className="space-y-3 rounded-xl border border-white/10 bg-white/5 p-4">
      <div className="space-y-1">
        <h3 className="font-medium">Trained likeness (LoRA)</h3>
        <p className="text-xs text-white/50">
          Training teaches the image model {name}&apos;s face from all their photos, which usually keeps identity better than
          reference photos. It needs at least {minPhotos} photos and takes a few minutes.
        </p>
      </div>

      {running ? (
        <p role="status" className="flex items-center gap-2 text-sm text-amber-300">
          <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-amber-300 border-t-transparent" />
          Training… ({latest!.status}). This page updates when it&apos;s done.
        </p>
      ) : trained ? (
        <p className="text-sm text-emerald-400">
          Trained {new Date(trained.at).toLocaleString()}. Images of {name} now use it (model &ldquo;FLUX + character LoRA&rdquo;).
        </p>
      ) : (
        <p className="text-sm text-white/60">Not trained yet.</p>
      )}
      {latest?.status === "failed" && !running && <p className="text-sm text-red-400">Last training failed: {latest.error}</p>}

      {!running && options.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={steps}
            onChange={(e) => setSteps(Number(e.target.value))}
            aria-label="Training steps"
            className="rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-sm"
          >
            {options.map((o) => (
              <option key={o.steps} value={o.steps}>
                {o.steps} steps · ≈ {formatUsd(o.costMicros)}
                {o.steps === 1000 ? " (recommended)" : ""}
              </option>
            ))}
          </select>
          <button
            onClick={train}
            disabled={busy || photoCount < minPhotos}
            className="rounded-md bg-white px-3 py-1.5 text-sm font-medium text-black disabled:opacity-50"
          >
            {busy ? "Starting…" : trained ? "Train again" : "Train"}
          </button>
          {photoCount < minPhotos && (
            <span className="text-xs text-amber-300">
              Add {minPhotos - photoCount} more photo{minPhotos - photoCount === 1 ? "" : "s"} first.
            </span>
          )}
        </div>
      )}
      {options.length === 0 && <p className="text-xs text-white/40">No training model is set up. Add a fal key on the Keys page.</p>}
      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
    </section>
  );
}
