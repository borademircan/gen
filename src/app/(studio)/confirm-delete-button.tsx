"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/**
 * A "Delete" button that asks once before it sends `DELETE url`.
 * Afterwards it runs `onDone` if given, else goes to `leaveTo`, else refreshes the page.
 */
export function ConfirmDeleteButton({
  url,
  name,
  question,
  leaveTo,
  onDone,
  label = "Delete",
  className = "",
}: {
  url: string;
  name: string;
  question: string;
  leaveTo?: string;
  onDone?: () => void;
  /** Text on the button before it asks (default "Delete"). */
  label?: string;
  className?: string;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    const res = await fetch(url, { method: "DELETE" });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setBusy(false);
      setError(body.error ?? "Couldn't delete it");
      return;
    }
    setBusy(false);
    setConfirming(false);
    if (onDone) onDone();
    else if (leaveTo) router.push(leaveTo);
    else router.refresh();
  }

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        title={`Delete “${name}”`}
        className={`rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/70 hover:border-red-400 hover:text-red-300 ${className}`}
      >
        {label}
      </button>
    );
  }
  return (
    <span role="group" aria-label={`Delete “${name}”?`} className={`flex flex-wrap items-center gap-2 text-sm ${className}`}>
      <span className="text-white/70">{question}</span>
      <button type="button" onClick={() => void remove()} disabled={busy} className="rounded-lg bg-red-500 px-3 py-1.5 font-medium text-white hover:bg-red-400 disabled:opacity-50">
        {busy ? "Deleting…" : "Delete"}
      </button>
      <button type="button" onClick={() => setConfirming(false)} disabled={busy} className="rounded-lg border border-white/15 px-3 py-1.5 text-white/80 hover:bg-white/10">
        Cancel
      </button>
      {error && <span className="text-xs text-red-400">{error}</span>}
    </span>
  );
}
