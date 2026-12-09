"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, cn, IconButton } from "@/components/ui";

/**
 * "Delete" for a board, asking once before it goes. The board's results stay in the Library.
 * In the editor (`leave`), it goes back to the boards list afterwards; on the list it refreshes.
 */
export function DeleteBoardButton({ id, name, leave = false, className = "" }: { id: string; name: string; leave?: boolean; className?: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/canvases/${id}`, { method: "DELETE" });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setBusy(false);
      setError(body.error ?? "Couldn't delete the board");
      return;
    }
    if (leave) router.push("/canvas");
    else router.refresh();
  }

  if (!confirming) {
    return (
      <IconButton
        icon="trash"
        label={`Delete “${name}”`}
        tip="end"
        onClick={() => setConfirming(true)}
        className={cn("hover:bg-danger-soft hover:text-danger", className)}
      />
    );
  }
  return (
    <span role="group" aria-label={`Delete “${name}”?`} className={cn("glass-3 flex max-w-xs flex-wrap items-center gap-2 rounded-card p-2.5 text-caption", className)}>
      <span className="basis-full px-1 text-ink-soft">Delete board? Results stay in the Library.</span>
      <Button variant="danger" size="sm" onClick={() => void remove()} disabled={busy} busy={busy}>
        {busy ? "Deleting…" : "Delete"}
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setConfirming(false)} disabled={busy}>
        Cancel
      </Button>
      {error && <span className="basis-full px-1 text-danger">{error}</span>}
    </span>
  );
}
