"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { IconButton } from "@/components/ui";

/** A list tile's Delete: asks `question`, sends `DELETE url`, then refreshes the list. */
export function DeleteTileButton({ url, label, question, className }: { url: string; label: string; question: string; className?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function remove() {
    if (!window.confirm(question)) return;
    setBusy(true);
    const res = await fetch(url, { method: "DELETE" }).catch(() => null);
    if (res?.ok) return router.refresh();
    setBusy(false);
    window.alert("Couldn't delete it. Try again.");
  }

  return <IconButton icon="trash" label={label} tip="bottom" variant="danger" size="sm" busy={busy} disabled={busy} onClick={remove} className={className} />;
}
