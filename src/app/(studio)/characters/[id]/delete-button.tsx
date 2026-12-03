"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function DeleteCharacterButton({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    if (!window.confirm(`Delete ${name} and their reference photos? This can't be undone. Images and videos already made stay in the library.`)) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/characters/${id}`, { method: "DELETE" });
    setBusy(false);
    if (res.ok) {
      router.push("/characters");
      router.refresh();
    } else {
      setError((await res.json().catch(() => ({}))).error ?? "Couldn't delete");
    }
  }

  return (
    <div className="space-y-1">
      <button onClick={remove} disabled={busy} className="rounded-md border border-red-400/40 px-3 py-1.5 text-sm text-red-300 hover:bg-red-400/10 disabled:opacity-50">
        {busy ? "Deleting…" : "Delete character"}
      </button>
      {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
    </div>
  );
}
