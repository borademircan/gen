"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { IconButton } from "@/components/ui";

/** Starts an empty 9:16 design and opens it. */
export function NewDesignButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/designs", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { design?: { id: string }; error?: string } | undefined;
    if (data?.design) return router.push(`/designs/${data.design.id}`);
    setBusy(false);
    setError(data?.error ?? "Couldn't start a new design");
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <IconButton icon="plus" label={busy ? "Starting…" : "New design"} variant="primary" size="lg" busy={busy} onClick={create} disabled={busy} />
      {error && <p className="text-caption text-danger">{error}</p>}
    </div>
  );
}
