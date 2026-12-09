"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Field, Icon, IconButton, Input, Notice, Panel, Textarea } from "@/components/ui";

const MIN = 3;
const MAX = 20;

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
    <form onSubmit={submit} className="h-fit">
      <Panel
        title="New character"
        subtitle={
          <>
            {MIN}–{MAX} clear photos of one person, from different angles and in different light. At least 512 px on the short side.
          </>
        }
        bodyClassName="space-y-4"
      >
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required placeholder="Name, e.g. Maya" aria-label="Name" />
        </Field>
        <Field label="Description">
          <Textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={300}
            rows={2}
            placeholder="Appearance notes added to prompts (optional), e.g. woman in her 30s, short black hair"
            aria-label="Description"
          />
        </Field>
        <label className="flex cursor-pointer flex-col items-center gap-2 rounded-control border border-dashed border-line-strong bg-surface-1/60 p-4 text-center text-body text-ink-soft transition-colors duration-(--dur-fast) hover:border-accent/50 hover:bg-accent-soft hover:text-ink">
          <Icon name="upload" className="size-5 text-ink-muted" />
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
          <ul className="grid grid-cols-5 gap-1.5">
            {previews.map((u, i) => (
              <li key={u}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={u} alt={`Photo ${i + 1}`} className="aspect-square w-full rounded-chip object-cover" />
              </li>
            ))}
          </ul>
        )}
        {files.length > 0 && !countOk && (
          <p className="text-caption text-warning">
            Use {MIN}–{MAX} photos (you chose {files.length}).
          </p>
        )}
        <label className="flex items-start gap-2.5 text-body text-ink-soft">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1 size-4 accent-accent" />
          <span>The person in these photos is me, or has given permission to use their likeness here.</span>
        </label>
        <div className="flex justify-end">
          <IconButton
            type="submit"
            icon="plus"
            variant="primary"
            size="lg"
            label={busy ? "Uploading…" : "Create character"}
            busy={busy}
            disabled={busy || !name.trim() || !countOk || !consent}
          />
        </div>
        {error && <Notice tone="danger">{error}</Notice>}
      </Panel>
    </form>
  );
}
