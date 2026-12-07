"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** "Cancel" for a queued or running job. The card updates itself through its live status stream. */
export function CancelJobButton({ id, refresh = false }: { id: string; refresh?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function cancel(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/generations/${id}/cancel`, { method: "POST" });
    setBusy(false);
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setError(body.error ?? "Couldn't cancel it");
      return;
    }
    if (refresh) router.refresh();
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        onClick={cancel}
        disabled={busy}
        title="Stops the job. A provider may still bill for work it has already started."
        className="rounded-md border border-white/15 px-2 py-0.5 text-xs text-white/70 hover:bg-white/10 disabled:opacity-50"
      >
        {busy ? "Cancelling…" : "Cancel"}
      </button>
      {error && <span className="text-xs text-red-400">{error}</span>}
    </span>
  );
}
