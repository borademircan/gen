"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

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
      <button onClick={create} disabled={busy} className="rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-black disabled:opacity-50">
        {busy ? "Starting…" : "New video"}
      </button>
      {error && <p className="text-xs text-red-400">{error}</p>}
    </div>
  );
}
