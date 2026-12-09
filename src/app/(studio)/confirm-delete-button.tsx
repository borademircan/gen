"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, IconButton } from "@/components/ui";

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
      <IconButton icon="trash" label={label === "Delete" ? `Delete “${name}”` : label} variant="danger" onClick={() => setConfirming(true)} className={className} />
    );
  }
  return (
    <span role="group" aria-label={`Delete “${name}”?`} className={`flex flex-wrap items-center gap-2 rounded-full border border-danger/25 bg-danger-soft py-1 pr-1 pl-3.5 text-body ${className}`}>
      <span className="text-ink-soft">{question}</span>
      <Button variant="danger" size="sm" icon="trash" onClick={() => void remove()} disabled={busy} busy={busy} className="bg-danger! text-canvas!">
        {busy ? "Deleting…" : "Delete"}
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setConfirming(false)} disabled={busy}>
        Cancel
      </Button>
      {error && <span className="text-caption text-danger">{error}</span>}
    </span>
  );
}
