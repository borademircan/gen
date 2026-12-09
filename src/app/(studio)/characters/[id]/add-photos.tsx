"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Icon, Spinner, iconButtonClass } from "@/components/ui";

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

  if (room <= 0) return <p className="text-caption text-ink-faint">This character has the maximum of 20 photos.</p>;
  const label = busy ? "Uploading…" : `Add photos (up to ${room} more)`;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <label data-tip={label} className={`${iconButtonClass()} cursor-pointer has-disabled:pointer-events-none has-disabled:opacity-40`}>
        {busy ? <Spinner className="size-[18px]" /> : <Icon name="upload" className="size-[18px]" />}
        <input
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp"
          aria-label={label}
          className="sr-only"
          disabled={busy}
          onChange={(e) => upload(Array.from(e.target.files ?? []))}
        />
      </label>
      {message && (
        <p role={message.ok ? "status" : "alert"} className={`text-caption ${message.ok ? "text-success" : "text-danger"}`}>
          {message.text}
        </p>
      )}
    </div>
  );
}
