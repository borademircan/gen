"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { IconButton } from "@/components/ui";

/** Deletes one design from the list after asking; its exported PNGs stay in the library. */
export function DeleteDesignButton({ id, name, className }: { id: string; name: string; className?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function remove() {
    if (!window.confirm(`Delete “${name.trim() || "Untitled design"}”? Its exported PNGs stay in the library.`)) return;
    setBusy(true);
    const res = await fetch(`/api/designs/${id}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) return router.refresh();
    setBusy(false);
    window.alert("Couldn't delete the design. Try again.");
  }

  return (
    <IconButton icon="trash" label="Delete this design" tip="bottom" variant="danger" size="sm" busy={busy} disabled={busy} onClick={remove} className={className} />
  );
}
