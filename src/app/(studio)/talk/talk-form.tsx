"use client";

import { useState } from "react";
import { estimateSpeechSeconds } from "@/lib/audio";
import type { AssetView, GenerationView } from "@/lib/generations";
import { formatUsd, MICROS } from "@/lib/pricing";
import type { ModelOption } from "../create-image";
import { GenerationCard } from "../generation-card";
import { postGeneration, useGenerationStreams } from "../use-generation-streams";
import { AvatarImagePicker } from "../avatars/avatar-images";
import { VoicePreview } from "../voice-preview";

const field = "rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white";
const MARGIN = 1.15; // same headroom the server reserves

/** images: the avatar's faces in order; the first (the portrait) is the default. */
export type AvatarOption = { id: string; name: string; portrait: AssetView; images: AssetView[]; voiceModelId: string; voice: string; voiceLabel: string };

export function TalkForm({
  voiceModels,
  talkModels,
  faces,
  initial,
  avatar,
}: {
  voiceModels: ModelOption[];
  talkModels: ModelOption[];
  faces: AssetView[];
  initial: GenerationView[];
  /** When set, the face and voice come from the avatar ("New post"). */
  avatar?: AvatarOption;
}) {
  const { items, add } = useGenerationStreams(initial);
  const [talkModelId, setTalkModelId] = useState(talkModels.find((m) => m.tier === "budget")?.id ?? talkModels[0]?.id ?? "");
  const [face, setFace] = useState<AssetView | null>(avatar?.portrait ?? null);
  const [mode, setMode] = useState<"script" | "upload">("script");
  const [voiceModelId, setVoiceModelId] = useState(avatar?.voiceModelId ?? voiceModels[0]?.id ?? "");
  const [voice, setVoice] = useState(avatar?.voice ?? voiceModels[0]?.capabilities.voices?.[0]?.id ?? "");
  const [script, setScript] = useState("");
  const [idea, setIdea] = useState("");
  const [seconds, setSeconds] = useState(20);
  const [track, setTrack] = useState<AssetView | null>(null);
  const [busy, setBusy] = useState<null | "script" | "optimize" | "upload" | "submit">(null);
  // The script before the last Optimize, so it can be undone; and whether tags were added.
  const [before, setBefore] = useState<{ script: string; tags: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const talkModel = talkModels.find((m) => m.id === talkModelId);
  const voiceModel = voiceModels.find((m) => m.id === voiceModelId);
  const speechSeconds = mode === "upload" ? (track?.durationS ?? 0) : script.trim() ? estimateSpeechSeconds(script) : 0;
  const ttsMicros = mode === "script" && voiceModel ? Math.round((script.length / 1000) * voiceModel.pricing.usd * MICROS) : 0;
  const talkMicros = talkModel
    ? Math.round(Math.ceil(speechSeconds * (mode === "script" ? MARGIN : 1)) * talkModel.pricing.usd * MICROS)
    : 0;
  const estimate = ttsMicros + talkMicros;

  async function writeScript() {
    setError(null);
    setBusy("script");
    try {
      const res = await fetch("/api/scripts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idea, seconds, avatarId: avatar?.id }),
      });
      const data = await res.json();
      if (!res.ok) setError(data.error ?? "Couldn't write a script");
      else setScript(data.script);
    } catch {
      setError("Network error. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function optimize() {
    setError(null);
    setBusy("optimize");
    try {
      const res = await fetch("/api/scripts/optimize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ script, voiceModelId, avatarId: avatar?.id }),
      });
      const data = await res.json();
      if (!res.ok) setError(data.error ?? "Couldn't optimize the script");
      else {
        setBefore({ script, tags: Boolean(data.tags) });
        setScript(data.script);
      }
    } catch {
      setError("Network error. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function upload(file: File, kind: "image" | "audio") {
    setError(null);
    setBusy("upload");
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch(`/api/uploads${kind === "audio" ? "?kind=audio" : ""}`, { method: "POST", body });
      const data = await res.json();
      if (!res.ok) setError(data.error ?? "Upload failed");
      else if (kind === "audio") setTrack(data.asset);
      else setFace(data.asset);
    } catch {
      setError("Upload failed. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!face || !talkModel) return;
    setError(null);
    setBusy("submit");
    const res = await postGeneration("/api/talk", {
      talkModelId,
      imageAssetId: face.id,
      avatarId: avatar?.id,
      ...(mode === "upload" ? { audioAssetId: track?.id } : { script, voiceModelId, voice }),
    });
    setBusy(null);
    if (res.ok) add(res.generation);
    else setError(res.error);
  }

  if (talkModels.length === 0) {
    return (
      <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
        No talking-clip model is available. Add a fal key on the Keys page (or ENABLE_MOCK_PROVIDER=1 for development).
      </p>
    );
  }

  return (
    <div className="space-y-8">
      <form onSubmit={submit} className="space-y-4 rounded-xl border border-white/10 bg-white/5 p-5">
        {!avatar && (
          <div className="space-y-2">
            <p className="text-sm text-white/70">Face</p>
            <div className="flex flex-wrap items-center gap-2">
              {face && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={face.url} alt="Selected face" className="h-14 w-14 rounded object-cover ring-2 ring-white" />
              )}
              <label className="cursor-pointer rounded-md border border-white/15 px-2 py-1 text-xs hover:bg-white/10">
                Upload photo
                <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0], "image")} />
              </label>
            </div>
            <ul className="flex flex-wrap gap-1.5">
              {faces.slice(0, 16).map((a) => (
                <li key={a.id}>
                  <button type="button" onClick={() => setFace(a)} aria-label="Use this image as the face" className={`block overflow-hidden rounded ${face?.id === a.id ? "ring-2 ring-white" : "opacity-70 hover:opacity-100"}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={a.url} alt="" className="h-12 w-12 object-cover" />
                  </button>
                </li>
              ))}
            </ul>
            <p className="text-xs text-white/40">Works best with a clear, front-facing photo of one person.</p>
          </div>
        )}

        {avatar && <AvatarImagePicker images={avatar.images} value={face?.id} onChange={setFace} name={avatar.name} />}

        {avatar ? (
          <div className="space-y-2">
            <p className="text-sm text-white/70">Idea for this post</p>
            <div className="flex flex-wrap gap-2">
              <input value={idea} onChange={(e) => setIdea(e.target.value)} maxLength={500} placeholder="e.g. three tips for better sleep" aria-label="Idea" className={`${field} min-w-64 flex-1`} />
              <select value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} aria-label="Length" className={field}>
                {[15, 20, 30].map((s) => (
                  <option key={s} value={s}>
                    about {s} s
                  </option>
                ))}
              </select>
              <button type="button" onClick={writeScript} disabled={!idea.trim() || busy !== null} className="rounded-md border border-white/15 px-3 py-1.5 text-sm hover:bg-white/10 disabled:opacity-50">
                {busy === "script" ? "Writing…" : "Write script"}
              </button>
            </div>
            <p className="text-xs text-white/40">Claude writes it in {avatar.name}&apos;s voice (about a cent). Edit it below before generating.</p>
          </div>
        ) : (
          <div className="flex gap-2 text-sm">
            {(["script", "upload"] as const).map((m) => (
              <button key={m} type="button" onClick={() => setMode(m)} className={`rounded-md px-3 py-1 ${mode === m ? "bg-white/15" : "text-white/60 hover:bg-white/10"}`}>
                {m === "script" ? "Type a script" : "Upload a voice track"}
              </button>
            ))}
          </div>
        )}

        {mode === "script" ? (
          <>
            <textarea value={script} onChange={(e) => { setScript(e.target.value); setBefore(null); }} rows={5} maxLength={3000} placeholder="What should they say?" aria-label="Script" className="w-full resize-y rounded-lg border border-white/15 bg-black/30 px-3 py-2 outline-none focus:border-white/40" />
            <div className="flex flex-wrap items-center gap-3 text-xs text-white/50">
              <button type="button" onClick={optimize} disabled={!script.trim() || busy !== null} title="Claude rewrites it to sound spoken, not read" className="rounded-md border border-white/15 px-3 py-1.5 text-sm text-white hover:bg-white/10 disabled:opacity-50">
                {busy === "optimize" ? "Optimizing…" : "Optimize"}
              </button>
              {before ? (
                <>
                  <span>{before.tags ? "Rewritten to sound spoken, with ElevenLabs tags for breaths and delivery." : "Rewritten to sound spoken (this voice can't use tags, so none were added)."}</span>
                  <button type="button" onClick={() => { setScript(before.script); setBefore(null); }} className="underline hover:text-white">
                    Undo
                  </button>
                </>
              ) : (
                <span>Claude makes it sound spoken; with ElevenLabs v3 or v4 it also adds tags like [sighs].</span>
              )}
            </div>
            {!avatar && (
              <div className="flex flex-wrap items-end gap-3">
                <label className="flex flex-col gap-1 text-xs text-white/60">
                  Voice model
                  <select value={voiceModelId} onChange={(e) => { setVoiceModelId(e.target.value); setVoice(voiceModels.find((m) => m.id === e.target.value)?.capabilities.voices?.[0]?.id ?? ""); }} className={field}>
                    {voiceModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs text-white/60">
                  Voice
                  <select value={voice} onChange={(e) => setVoice(e.target.value)} className={field}>
                    {(voiceModel?.capabilities.voices ?? []).map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </label>
                <VoicePreview voiceModelId={voiceModelId} voice={voice} />
              </div>
            )}
            {avatar && (
              <p className="text-xs text-white/50">
                Voice: {avatar.voiceLabel} <VoicePreview voiceModelId={avatar.voiceModelId} voice={avatar.voice} />
              </p>
            )}
          </>
        ) : (
          <div className="flex items-center gap-3 text-sm">
            <label className="cursor-pointer rounded-md border border-white/15 px-3 py-1.5 hover:bg-white/10">
              {busy === "upload" ? "Uploading…" : "Choose MP3 or WAV"}
              <input type="file" accept="audio/mpeg,audio/wav,.mp3,.wav" className="sr-only" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0], "audio")} />
            </label>
            {track && <span className="text-white/60">{track.durationS} s track ready</span>}
          </div>
        )}

        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-white/60">
            Video model
            <select value={talkModelId} onChange={(e) => setTalkModelId(e.target.value)} className={field}>
              {talkModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <div className="ml-auto flex items-center gap-3">
            <span className="text-sm text-white/60" title="Voice + video, from published prices; the clip is billed by its actual length">
              {speechSeconds ? `≈ ${speechSeconds} s · ≈ ${formatUsd(estimate)}` : ""}
            </span>
            <button disabled={busy !== null || !face || (mode === "script" ? !script.trim() || !voice : !track)} className="rounded-lg bg-white px-4 py-2 font-medium text-black disabled:opacity-50">
              {busy === "submit" ? "Starting…" : "Make clip"}
            </button>
          </div>
        </div>
        {talkModel?.description && <p className="text-xs text-white/50">{talkModel.description}</p>}
        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}
      </form>

      <section className="space-y-3">
        <h2 className="text-sm font-medium text-white/70">{avatar ? `${avatar.name}'s clips` : "Recent talking clips"}</h2>
        {items.length === 0 && <p className="text-sm text-white/40">Nothing yet.</p>}
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((g) => (
            <GenerationCard key={g.id} g={g} />
          ))}
        </ul>
      </section>
    </div>
  );
}
