"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { IconButton } from "@/components/ui";
import { postGeneration } from "../../use-generation-streams";

/** Re-run with the same settings; charged like a new request. */
export function RerunButton({ id, estimate }: { id: string; estimate: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function rerun() {
    setError(null);
    setBusy(true);
    const res = await postGeneration(`/api/generations/${id}/rerun`);
    setBusy(false);
    if (res.ok) router.push(`/library/${res.generation.id}`);
    else setError(res.error);
  }

  return (
    <div className="space-y-1">
      <span className="flex items-center gap-2">
        <IconButton icon="refresh" label={busy ? "Starting…" : `Re-run (≈ ${estimate})`} variant="flare" onClick={rerun} disabled={busy} busy={busy} />
        <span className="font-mono text-caption tabular-nums text-ink-muted">≈ {estimate}</span>
      </span>
      {error && (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
