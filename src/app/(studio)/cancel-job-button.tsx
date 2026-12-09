"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { IconButton } from "@/components/ui";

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
      <IconButton
        icon="x"
        label={busy ? "Cancelling…" : "Cancel job (a provider may still bill for work already started)"}
        tip="end"
        size="sm"
        variant="danger"
        onClick={cancel}
        busy={busy}
        disabled={busy}
      />
      {error && <span className="text-caption text-danger">{error}</span>}
    </span>
  );
}
