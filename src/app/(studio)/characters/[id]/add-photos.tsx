"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function AddPhotos({ id, room }: { id: string; room: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function upload(files: File[]) {
    if (files.length === 0) return;
    setBusy(true);
    setMessage(null);
    try {
      const body = new FormData();
      files.forEach((f) => body.append("photos", f));
      const res = await fetch(`/api/characters/${id}/photos`, { method: "POST", body });
      const data = await res.json();
      if (!res.ok) setMessage({ ok: false, text: data.error ?? "Couldn't add the photos" });
      else {
        setMessage({ ok: true, text: `Added ${data.added} photo${data.added === 1 ? "" : "s"}.` });
        router.refresh();
      }
    } catch {
      setMessage({ ok: false, text: "Upload failed. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  if (room <= 0) return <p className="text-xs text-white/40">This character has the maximum of 20 photos.</p>;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <label className="cursor-pointer rounded-md border border-white/15 px-3 py-1.5 text-sm hover:bg-white/10">
        {busy ? "Uploading…" : `Add photos (up to ${room} more)`}
        <input
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          disabled={busy}
          onChange={(e) => upload(Array.from(e.target.files ?? []))}
        />
      </label>
      {message && (
        <p role={message.ok ? "status" : "alert"} className={`text-xs ${message.ok ? "text-emerald-400" : "text-red-400"}`}>
          {message.text}
        </p>
      )}
    </div>
  );
}
