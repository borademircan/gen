"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

const MIN = 3;
const MAX = 20;
const field = "w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm outline-none focus:border-white/40";

export function NewCharacterForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Free the preview URLs when the selection changes or the form unmounts.
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);

  const countOk = files.length >= MIN && files.length <= MAX;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const body = new FormData();
      body.append("name", name);
      body.append("description", description);
      body.append("consent", consent ? "yes" : "no");
      files.forEach((f) => body.append("photos", f));
      const res = await fetch("/api/characters", { method: "POST", body });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Couldn't create the character");
        return;
      }
      router.push(`/characters/${data.character.id}`);
    } catch {
      setError("Upload failed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="h-fit space-y-4 rounded-xl border border-white/10 bg-white/5 p-5">
      <div>
        <h2 className="font-medium">New character</h2>
        <p className="text-xs text-white/50">
          {MIN}–{MAX} clear photos of one person, from different angles and in different light. At least 512 px on the short side.
        </p>
      </div>
      <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required placeholder="Name, e.g. Maya" aria-label="Name" className={field} />
      <textarea
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        maxLength={300}
        rows={2}
        placeholder="Appearance notes added to prompts (optional), e.g. woman in her 30s, short black hair"
        aria-label="Description"
        className={field}
      />
      <label className="block cursor-pointer rounded-lg border border-dashed border-white/20 p-3 text-center text-sm text-white/70 hover:bg-white/5">
        {files.length ? `${files.length} photo${files.length === 1 ? "" : "s"} selected. Choose again to replace` : "Choose photos"}
        <input
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
        />
      </label>
      {previews.length > 0 && (
        <ul className="grid grid-cols-5 gap-1">
          {previews.map((u, i) => (
            <li key={u}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={u} alt={`Photo ${i + 1}`} className="aspect-square w-full rounded object-cover" />
            </li>
          ))}
        </ul>
      )}
      {files.length > 0 && !countOk && (
        <p className="text-xs text-amber-300">
          Use {MIN}–{MAX} photos (you chose {files.length}).
        </p>
      )}
      <label className="flex items-start gap-2 text-sm text-white/80">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1" />
        <span>The person in these photos is me, or has given permission to use their likeness here.</span>
      </label>
      <button disabled={busy || !name.trim() || !countOk || !consent} className="w-full rounded-lg bg-white px-3 py-2 font-medium text-black disabled:opacity-50">
        {busy ? "Uploading…" : "Create character"}
      </button>
      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
    </form>
  );
}
