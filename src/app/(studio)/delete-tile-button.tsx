"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { IconButton } from "@/components/ui";

/** A tile's Delete: asks `question`, sends `DELETE url`, then runs `onDone` (if given) and refreshes the page. */
export function DeleteTileButton({ url, label, question, onDone, className }: { url: string; label: string; question: string; onDone?: () => void; className?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function remove() {
    if (!window.confirm(question)) return;
    setBusy(true);
    const res = await fetch(url, { method: "DELETE" }).catch(() => null);
    if (res?.ok) {
      onDone?.();
      return router.refresh();
    }
    setBusy(false);
    const body = (await res?.json().catch(() => ({}))) as { error?: string } | undefined;
    window.alert(body?.error ?? "Couldn't delete it. Try again.");
  }

  return <IconButton icon="trash" label={label} tip="bottom" variant="danger" size="sm" busy={busy} disabled={busy} onClick={remove} className={className} />;
}
