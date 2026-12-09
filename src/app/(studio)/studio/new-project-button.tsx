"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { IconButton } from "@/components/ui";

/** Starts an empty Studio project and opens it. */
export function NewProjectButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/studio", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    const data = (await res.json().catch(() => ({}))) as { project?: { id: string }; error?: string };
    if (data.project) return router.push(`/studio/${data.project.id}`);
    setBusy(false);
    setError(data.error ?? "Couldn't start a new video");
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <IconButton icon="plus" label={busy ? "Starting…" : "New video"} variant="primary" size="lg" busy={busy} onClick={create} disabled={busy} />
      {error && <p className="text-caption text-danger">{error}</p>}
    </div>
  );
}
