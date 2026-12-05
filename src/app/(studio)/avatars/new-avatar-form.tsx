"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { AssetView } from "@/lib/generations";
import { VoicePreview } from "../voice-preview";

const field = "w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm outline-none focus:border-white/40";
type VoiceModel = { id: string; name: string; voices: { id: string; label: string }[] };

/** An avatar's current values, when the form edits one instead of creating one. */
export type EditableAvatar = {
  id: string;
  name: string;
  portrait: AssetView;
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
  const [portrait, setPortrait] = useState<AssetView | null>(avatar?.portrait ?? null);
  const [voiceModelId, setVoiceModelId] = useState(avatar?.voiceModelId ?? voiceModels[0]?.id ?? "");
  const [voice, setVoice] = useState(avatar?.voice ?? voiceModels[0]?.voices[0]?.id ?? "");
  const [bio, setBio] = useState(avatar?.bio ?? "");
  const [tone, setTone] = useState(avatar?.tone ?? "");
  const [style, setStyle] = useState(avatar?.style ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const vm = voiceModels.find((m) => m.id === voiceModelId);
  // Keep the avatar's saved voice selectable even if its model no longer lists it.
  const voiceOptions = avatar && voiceModelId === avatar.voiceModelId && !vm?.voices.some((v) => v.id === avatar.voice) ? [{ id: avatar.voice, label: avatar.voiceLabel }, ...(vm?.voices ?? [])] : (vm?.voices ?? []);

  async function uploadPortrait(file: File) {
    const body = new FormData();
    body.append("file", file);
    const res = await fetch("/api/uploads", { method: "POST", body });
    const data = await res.json();
    if (res.ok) setPortrait(data.asset);
    else setError(data.error ?? "Upload failed");
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch(avatar ? `/api/avatars/${avatar.id}` : "/api/avatars", {
      method: avatar ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, portraitAssetId: portrait?.id, voiceModelId, voice, bio, tone, style }),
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
        <p className="text-xs text-white/60">Portrait (the face that talks)</p>
        <div className="flex flex-wrap gap-1.5">
          {portrait && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={portrait.url} alt="Selected portrait" className="h-14 w-14 rounded object-cover ring-2 ring-white" />
          )}
          <label className="flex h-14 cursor-pointer items-center rounded border border-dashed border-white/20 px-2 text-xs text-white/60 hover:bg-white/5">
            Upload
            <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => e.target.files?.[0] && uploadPortrait(e.target.files[0])} />
          </label>
        </div>
        <ul className="flex flex-wrap gap-1">
          {portraits.slice(0, 12).map((a) => (
            <li key={a.id}>
              <button type="button" onClick={() => setPortrait(a)} aria-label="Use as portrait" className={`block overflow-hidden rounded ${portrait?.id === a.id ? "ring-2 ring-white" : "opacity-70 hover:opacity-100"}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={a.url} alt="" className="h-10 w-10 object-cover" />
              </button>
            </li>
          ))}
        </ul>
        <p className="text-xs text-white/40">Tip: make a portrait of a character on the Image page first, then pick it here.</p>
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
        <button disabled={busy || !name.trim() || !portrait || !voice} className="flex-1 rounded-lg bg-white px-3 py-2 font-medium text-black disabled:opacity-50">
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
