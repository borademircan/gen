"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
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
      <button onClick={rerun} disabled={busy} className="rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-black disabled:opacity-50">
        {busy ? "Starting…" : `Re-run (≈ ${estimate})`}
      </button>
      {error && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}

/** Moves the item into your private library, or back to the shared one. */
export function PrivateButton({ id, isPrivate }: { id: string; isPrivate: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    setError(null);
    setBusy(true);
    const res = await fetch("/api/generations/private", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids: [id], private: !isPrivate }),
    }).catch(() => null);
    setBusy(false);
    if (res?.ok) router.refresh();
    else setError((await res?.json().catch(() => null))?.error ?? "Couldn't move it. Try again.");
  }

  return (
    <div className="space-y-1">
      <button onClick={toggle} disabled={busy} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm hover:bg-white/10 disabled:opacity-50">
        {busy ? "Moving…" : isPrivate ? "Move back to Library" : "Move to private"}
      </button>
      {error && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
