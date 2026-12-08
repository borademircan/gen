"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { AssetView } from "@/lib/generations";
import { Icon, IconButton, tipAt } from "../studio/studio-icons";
import { VoicePreview } from "../voice-preview";
import { thumb } from "./thumb";

/** Most images an avatar can hold (the server checks the same limit). */
const MAX_IMAGES = 12;

const field = "w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm outline-none focus:border-white/40";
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
    <form onSubmit={submit} className="h-fit space-y-4 rounded-xl border border-white/10 bg-white/5 p-5">
      <h2 className="font-medium">{avatar ? `Edit ${avatar.name}` : "New avatar"}</h2>
      <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} placeholder="Name, e.g. Maya" aria-label="Name" className={field} />

      <div className="space-y-2">
        <p className="text-xs text-white/60">
          Images (the faces that talk) · {images.length}/{MAX_IMAGES}
        </p>
        <ul className="flex flex-wrap gap-1.5">
          {images.map((a, i) => (
            <li key={a.id} className="group relative">
              <button
                type="button"
                onClick={() => makeDefault(a.id)}
                disabled={i === 0}
                aria-label={i === 0 ? "Default image" : "Make this the default image"}
                data-tip={i === 0 ? "Default image" : "Make default"}
                className={`${tipAt("top")} block rounded ${i === 0 ? "ring-2 ring-white" : "ring-1 ring-white/20"}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={thumb(a)} alt="" className="h-14 w-14 rounded object-cover" />
              </button>
              <IconButton
                icon="x"
                label="Remove image"
                variant="ghost"
                onClick={() => removeImage(a.id)}
                className="absolute -right-1.5 -top-1.5 !size-5 rounded-full bg-black/80 [&_svg]:size-3"
              />
            </li>
          ))}
          {images.length < MAX_IMAGES && (
            <li>
              <label aria-label="Upload images" data-tip={uploading ? "Uploading…" : "Upload images"} className={`${tipAt("top")} flex h-14 w-14 cursor-pointer items-center justify-center rounded border border-dashed border-white/20 text-white/60 hover:bg-white/5`}>
                <Icon name={uploading ? "refresh" : "upload"} className={`size-5 ${uploading ? "animate-spin" : ""}`} />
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
        <p className="text-xs text-white/40">The first image is the default; pick another when you make a clip. Add from your recent images:</p>
        <ul className="flex flex-wrap gap-1">
          {portraits.slice(0, 12).map((a) => (
            <li key={a.id}>
              <button
                type="button"
                onClick={() => (has(a) ? removeImage(a.id) : addImage(a))}
                disabled={!has(a) && images.length >= MAX_IMAGES}
                aria-pressed={has(a)}
                aria-label={has(a) ? "Remove from the avatar" : "Add to the avatar"}
                className={`block overflow-hidden rounded disabled:opacity-30 ${has(a) ? "ring-2 ring-white" : "opacity-70 hover:opacity-100"}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={thumb(a)} alt="" className="h-10 w-10 object-cover" />
              </button>
            </li>
          ))}
        </ul>
        <p className="text-xs text-white/40">Tip: make portraits of a character on the Image page first, then pick them here.</p>
      </div>

      <div className="space-y-2">
        <p className="text-xs text-white/60">Voice</p>
        <div className="flex flex-wrap items-center gap-2">
          <select value={voiceModelId} onChange={(e) => { setVoiceModelId(e.target.value); setVoice(voiceModels.find((m) => m.id === e.target.value)?.voices[0]?.id ?? ""); }} aria-label="Voice model" className="rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-sm">
            {voiceModels.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          <select value={voice} onChange={(e) => setVoice(e.target.value)} aria-label="Voice" className="rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-sm">
            {voiceOptions.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
          <VoicePreview voiceModelId={voiceModelId} voice={voice} />
        </div>
      </div>

      <textarea value={bio} onChange={(e) => setBio(e.target.value)} maxLength={600} rows={2} placeholder="Who they are (optional), e.g. a sleep coach who keeps things simple" aria-label="Bio" className={field} />
      <input value={tone} onChange={(e) => setTone(e.target.value)} maxLength={200} placeholder="Tone (optional), e.g. warm, upbeat" aria-label="Tone" className={field} />
      <input value={style} onChange={(e) => setStyle(e.target.value)} maxLength={300} placeholder="Style notes (optional), e.g. short sentences, ends with a question" aria-label="Style" className={field} />

      <div className="flex gap-2">
        <button disabled={busy || !name.trim() || !images.length || !voice || uploading} className="flex-1 rounded-lg bg-white px-3 py-2 font-medium text-black disabled:opacity-50">
          {avatar ? (busy ? "Saving…" : "Save changes") : busy ? "Creating…" : "Create avatar"}
        </button>
        {avatar && (
          <button type="button" onClick={onDone} disabled={busy} className="rounded-lg border border-white/15 px-3 py-2 text-sm hover:bg-white/10">
            Cancel
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
    </form>
  );
}
