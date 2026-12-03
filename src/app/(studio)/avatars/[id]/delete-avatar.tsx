"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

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
  return (
    <button onClick={remove} disabled={busy} className="rounded-md border border-red-400/40 px-3 py-1.5 text-sm text-red-300 hover:bg-red-400/10 disabled:opacity-50">
      {busy ? "Deleting…" : "Delete avatar"}
    </button>
  );
}
