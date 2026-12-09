"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { IconButton } from "@/components/ui";

export function DeleteAvatar({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function remove() {
    if (!window.confirm(`Delete ${name}? Clips already made stay in the library.`)) return;
    setBusy(true);
    const res = await fetch(`/api/avatars/${id}`, { method: "DELETE" });
    setBusy(false);
    if (res.ok) {
      router.push("/avatars");
      router.refresh();
    } else {
      window.alert((await res.json().catch(() => ({}))).error ?? "Couldn't delete");
    }
  }
  return <IconButton icon="trash" variant="danger" label={busy ? "Deleting…" : "Delete avatar"} busy={busy} onClick={remove} disabled={busy} />;
}
