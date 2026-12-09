"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { AssetView } from "@/lib/generations";
import { Button, Field, Icon, IconButton, Input, Notice, Panel, Select, Spinner, Textarea } from "@/components/ui";
import { VoicePreview } from "../voice-preview";
import { thumb } from "./thumb";

/** Most images an avatar can hold (the server checks the same limit). */
const MAX_IMAGES = 12;

type VoiceModel = { id: string; name: string; voices: { id: string; label: string }[] };

/** An avatar's current values, when the form edits one instead of creating one. */
export type EditableAvatar = {
  id: string;
  name: string;
  images: AssetView[];
  voiceModelId: string;
  voice: string;
  voiceLabel: string;
  bio: string | null;
  tone: string | null;
  style: string | null;
};

export function NewAvatarForm({
  portraits,
  voiceModels,
  avatar,
  onDone,
}: {
  portraits: AssetView[];
  voiceModels: VoiceModel[];
  avatar?: EditableAvatar;
  /** Edit mode: called after saving or on Cancel. */
  onDone?: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState(avatar?.name ?? "");
  // The first image is the default face when generating.
  const [images, setImages] = useState<AssetView[]>(avatar?.images ?? []);
  const [voiceModelId, setVoiceModelId] = useState(avatar?.voiceModelId ?? voiceModels[0]?.id ?? "");
  const [voice, setVoice] = useState(avatar?.voice ?? voiceModels[0]?.voices[0]?.id ?? "");
  const [bio, setBio] = useState(avatar?.bio ?? "");
  const [tone, setTone] = useState(avatar?.tone ?? "");
  const [style, setStyle] = useState(avatar?.style ?? "");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const vm = voiceModels.find((m) => m.id === voiceModelId);
  // Keep the avatar's saved voice selectable even if its model no longer lists it.
  const voiceOptions = avatar && voiceModelId === avatar.voiceModelId && !vm?.voices.some((v) => v.id === avatar.voice) ? [{ id: avatar.voice, label: avatar.voiceLabel }, ...(vm?.voices ?? [])] : (vm?.voices ?? []);

  const has = (a: AssetView) => images.some((x) => x.id === a.id);
  const addImage = (a: AssetView) => setImages((list) => (list.some((x) => x.id === a.id) || list.length >= MAX_IMAGES ? list : [...list, a]));
  const removeImage = (id: string) => setImages((list) => list.filter((x) => x.id !== id));
  const makeDefault = (id: string) => setImages((list) => [...list.filter((x) => x.id === id), ...list.filter((x) => x.id !== id)]);

  async function uploadImages(files: File[]) {
    setUploading(true);
    setError(null);
    for (const file of files.slice(0, MAX_IMAGES - images.length)) {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/uploads", { method: "POST", body });
      const data = await res.json().catch(() => ({}));
      if (res.ok) addImage(data.asset);
      else setError(data.error ?? "Upload failed");
    }
    setUploading(false);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch(avatar ? `/api/avatars/${avatar.id}` : "/api/avatars", {
      method: avatar ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, imageAssetIds: images.map((i) => i.id), voiceModelId, voice, bio, tone, style }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(data.error ?? (avatar ? "Couldn't save the avatar" : "Couldn't create the avatar"));
    if (avatar) {
      router.refresh();
      onDone?.();
    } else router.push(`/avatars/${data.avatar.id}`);
  }

  return (
    <form onSubmit={submit} className="h-fit">
      <Panel title={avatar ? `Edit ${avatar.name}` : "New avatar"} bodyClassName="space-y-5">
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} placeholder="Name, e.g. Maya" aria-label="Name" />
        </Field>

        <div className="space-y-2">
          <p className="text-caption font-medium text-ink-muted">
            Images (the faces that talk) · <span className="font-mono tabular-nums">{images.length}/{MAX_IMAGES}</span>
          </p>
          <ul className="flex flex-wrap gap-2">
            {images.map((a, i) => (
              <li key={a.id} className="group relative">
                <button
                  type="button"
                  onClick={() => makeDefault(a.id)}
                  disabled={i === 0}
                  aria-label={i === 0 ? "Default image" : "Make this the default image"}
                  data-tip={i === 0 ? "Default image" : "Make default"}
                  className={`block rounded-control ${i === 0 ? "ring-2 ring-accent ring-offset-2 ring-offset-surface-2" : "ring-1 ring-line-strong hover:ring-accent/60"}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={thumb(a)} alt="" className="size-14 rounded-control object-cover" />
                </button>
                <IconButton
                  icon="x"
                  label="Remove image"
                  variant="glass"
                  size="sm"
                  onClick={() => removeImage(a.id)}
                  className="absolute -top-1.5 -right-1.5 size-5! [&_svg]:size-3!"
                />
              </li>
            ))}
            {images.length < MAX_IMAGES && (
              <li>
                <label
                  aria-label="Upload images"
                  data-tip={uploading ? "Uploading…" : "Upload images"}
                  className="flex size-14 cursor-pointer items-center justify-center rounded-control border border-dashed border-line-strong text-ink-muted transition-colors duration-(--dur-fast) hover:border-accent/50 hover:bg-accent-soft hover:text-ink"
                >
                  {uploading ? <Spinner className="size-5" /> : <Icon name="upload" className="size-5" />}
                  <input
                    type="file"
                    multiple
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    disabled={uploading}
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []);
                      e.target.value = "";
                      if (files.length) uploadImages(files);
                    }}
                  />
                </label>
              </li>
            )}
          </ul>
          <p className="text-caption text-ink-faint">The first image is the default; pick another when you make a clip. Add from your recent images:</p>
          <ul className="flex flex-wrap gap-1.5">
            {portraits.slice(0, 12).map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  onClick={() => (has(a) ? removeImage(a.id) : addImage(a))}
                  disabled={!has(a) && images.length >= MAX_IMAGES}
                  aria-pressed={has(a)}
                  aria-label={has(a) ? "Remove from the avatar" : "Add to the avatar"}
                  className={`block overflow-hidden rounded-chip transition-opacity duration-(--dur-fast) disabled:opacity-30 ${has(a) ? "ring-2 ring-accent" : "opacity-60 hover:opacity-100"}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={thumb(a)} alt="" className="size-10 object-cover" />
                </button>
              </li>
            ))}
          </ul>
          <p className="text-caption text-ink-faint">Tip: make portraits of a character on the Image page first, then pick them here.</p>
        </div>

        <div className="space-y-2">
          <p className="text-caption font-medium text-ink-muted">Voice</p>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={voiceModelId} onChange={(e) => { setVoiceModelId(e.target.value); setVoice(voiceModels.find((m) => m.id === e.target.value)?.voices[0]?.id ?? ""); }} aria-label="Voice model" className="min-w-40 flex-1">
              {voiceModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Select>
            <Select value={voice} onChange={(e) => setVoice(e.target.value)} aria-label="Voice" className="min-w-40 flex-1">
              {voiceOptions.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </Select>
            <VoicePreview voiceModelId={voiceModelId} voice={voice} />
          </div>
        </div>

        <Field label="Bio">
          <Textarea value={bio} onChange={(e) => setBio(e.target.value)} maxLength={600} rows={2} placeholder="Who they are (optional), e.g. a sleep coach who keeps things simple" aria-label="Bio" />
        </Field>
        <Field label="Tone">
          <Input value={tone} onChange={(e) => setTone(e.target.value)} maxLength={200} placeholder="Tone (optional), e.g. warm, upbeat" aria-label="Tone" />
        </Field>
        <Field label="Style">
          <Input value={style} onChange={(e) => setStyle(e.target.value)} maxLength={300} placeholder="Style notes (optional), e.g. short sentences, ends with a question" aria-label="Style" />
        </Field>

        {avatar ? (
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onDone} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" icon="check" busy={busy} disabled={busy || !name.trim() || !images.length || !voice || uploading}>
              {busy ? "Saving…" : "Save changes"}
            </Button>
          </div>
        ) : (
          <div className="flex justify-end">
            <IconButton
              type="submit"
              icon="plus"
              variant="primary"
              size="lg"
              label={busy ? "Creating…" : "Create avatar"}
              busy={busy}
              disabled={busy || !name.trim() || !images.length || !voice || uploading}
            />
          </div>
        )}
        {error && <Notice tone="danger">{error}</Notice>}
      </Panel>
    </form>
  );
}
