"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function NewBoardButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function create() {
    setBusy(true);
    const res = await fetch("/api/canvases", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    const data = (await res.json().catch(() => ({}))) as { canvas?: { id: string } };
    if (data.canvas) router.push(`/canvas/${data.canvas.id}`);
    else setBusy(false);
  }
  return (
    <button onClick={create} disabled={busy} className="rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-black disabled:opacity-50">
      {busy ? "Creating…" : "New board"}
    </button>
  );
}
