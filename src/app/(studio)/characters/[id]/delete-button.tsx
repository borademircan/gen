"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { IconButton } from "@/components/ui";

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
      <IconButton icon="trash" variant="danger" label={busy ? "Deleting…" : "Delete character"} busy={busy} onClick={remove} disabled={busy} />
      {error && (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
