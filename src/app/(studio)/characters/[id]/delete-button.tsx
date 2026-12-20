"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { IconButton } from "@/components/ui";

export function DeleteCharacterButton({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    if (!window.confirm(`Move ${name} to the trash? You can restore them from Characters → Trash.`)) return;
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
      <IconButton icon="trash" variant="danger" label={busy ? "Moving to the trash…" : "Move to the trash"} busy={busy} onClick={remove} disabled={busy} />
      {error && (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
