"use client";

import { useState } from "react";
import type { AssetView } from "@/lib/generations";
import type { ModelOption } from "../create-image";
import { VoicePreview } from "../voice-preview";

// Animation's sound settings: who speaks (a generated voice you pick, or your own recording), the
// lines (your script, or Claude's), and the music (ElevenLabs, Suno, or your own track).

const field = "rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white";

export type AnimationSoundState = {
  voiceSource: "generate" | "upload";
  voiceModelId: string;
  voice: string;
  voiceTrack: AssetView | null;
  script: string;
  /** "generate" is ElevenLabs Music through fal. */
  musicSource: "generate" | "suno" | "upload";
  musicTrack: AssetView | null;
};

/** Starts on ElevenLabs' "George" when it's offered, otherwise the first voice of the first model. */
export function initialAnimationSound(voiceModels: ModelOption[]): AnimationSoundState {
  const withGeorge = voiceModels.find((m) => m.capabilities.voices?.some((v) => /^George\b/.test(v.label)));
  const model = withGeorge ?? voiceModels[0];
  const voices = model?.capabilities.voices ?? [];
  return {
    voiceSource: "generate",
    voiceModelId: model?.id ?? "",
    voice: (voices.find((v) => /^George\b/.test(v.label)) ?? voices[0])?.id ?? "",
    voiceTrack: null,
    script: "",
    musicSource: "generate",
    musicTrack: null,
  };
}

/** What the sound settings add to the request. */
export function animationSoundRequest(s: AnimationSoundState, voiceOn: boolean, musicOn: boolean) {
  return {
    voiceScript: voiceOn && s.script.trim() ? s.script : null,
    ...(voiceOn && s.voiceSource === "generate" && s.voiceModelId && s.voice ? { voiceModelId: s.voiceModelId, voice: s.voice } : {}),
    ...(voiceOn && s.voiceSource === "upload" && s.voiceTrack ? { voiceAssetId: s.voiceTrack.id } : {}),
    ...(musicOn && s.musicSource === "upload" && s.musicTrack ? { musicAssetId: s.musicTrack.id } : {}),
    ...(musicOn && s.musicSource === "suno" ? { musicEngine: "suno" as const } : {}),
  };
}

/** True when an upload was chosen but nothing has been uploaded yet. */
export function animationSoundIncomplete(s: AnimationSoundState, voiceOn: boolean, musicOn: boolean) {
  return (voiceOn && s.voiceSource === "upload" && !s.voiceTrack) || (musicOn && s.musicSource === "upload" && !s.musicTrack);
}

export function AnimationSound({
  voiceModels,
  voiceOn,
  musicOn,
  value: s,
  onChange,
  duration,
}: {
  voiceModels: ModelOption[];
  voiceOn: boolean;
  musicOn: boolean;
  value: AnimationSoundState;
  onChange: (s: AnimationSoundState) => void;
  duration: number;
}) {
  const [uploading, setUploading] = useState<"voice" | "music" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<AnimationSoundState>) => onChange({ ...s, ...patch });
  const voiceModel = voiceModels.find((m) => m.id === s.voiceModelId);

  async function upload(file: File, which: "voice" | "music") {
    setError(null);
    setUploading(which);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/uploads?kind=audio", { method: "POST", body });
      const data = await res.json();
      if (!res.ok) setError(data.error ?? "Upload failed");
      else set(which === "voice" ? { voiceTrack: data.asset } : { musicTrack: data.asset });
    } catch {
      setError("Upload failed. Try again.");
    } finally {
      setUploading(null);
    }
  }

  if (!voiceOn && !musicOn) return null;

  const sourceButtons = <T extends string>(current: T, pick: (v: T) => void, options: T[], labels: string[]) => (
    <div className="flex gap-1">
      {options.map((v, i) => (
        <button
          key={v}
          type="button"
          onClick={() => pick(v)}
          className={`rounded-md border px-2 py-1 text-xs ${current === v ? "border-white bg-white text-black" : "border-white/15 text-white/70 hover:bg-white/10"}`}
        >
          {labels[i]}
        </button>
      ))}
    </div>
  );

  const uploadButton = (which: "voice" | "music", track: AssetView | null) => (
    <div className="flex items-center gap-2 text-xs">
      <label className="cursor-pointer rounded-md border border-white/15 px-2 py-1 hover:bg-white/10">
        {uploading === which ? "Uploading…" : track ? "Replace file" : "Upload audio"}
        <input type="file" accept="audio/*" className="sr-only" disabled={uploading !== null} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0], which)} />
      </label>
      {track && <span className="text-white/60">{track.durationS ? `${track.durationS} s track ready` : "Track ready"}</span>}
    </div>
  );

  return (
    <div className="space-y-3 rounded-lg border border-white/10 p-3">
      {voiceOn && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3 text-sm text-white/70">
            Voice-over
            {sourceButtons(s.voiceSource, (v) => set({ voiceSource: v }), ["generate", "upload"], ["Generated voice", "My recording"])}
          </div>
          {s.voiceSource === "generate" ? (
            voiceModels.length ? (
              <div className="flex flex-wrap items-end gap-3">
                <label className="flex flex-col gap-1 text-xs text-white/60">
                  Voice model
                  <select
                    value={s.voiceModelId}
                    onChange={(e) => set({ voiceModelId: e.target.value, voice: voiceModels.find((m) => m.id === e.target.value)?.capabilities.voices?.[0]?.id ?? "" })}
                    className={field}
                  >
                    {voiceModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs text-white/60">
                  Voice
                  <select value={s.voice} onChange={(e) => set({ voice: e.target.value })} className={field}>
                    {(voiceModel?.capabilities.voices ?? []).map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </label>
                <VoicePreview voiceModelId={s.voiceModelId} voice={s.voice} />
              </div>
            ) : (
              <p className="text-xs text-amber-200">No voice model is set up. Add an ElevenLabs or fal key on the Keys page.</p>
            )
          ) : (
            <>
              {uploadButton("voice", s.voiceTrack)}
              <p className="text-xs text-white/40">Plays from the start, up to {duration} s. Your voices made in ElevenLabs (cloned or designed) are in the Voice list under Generated voice.</p>
            </>
          )}
          <label className="flex flex-col gap-1 text-xs text-white/60">
            {s.voiceSource === "generate"
              ? "Script (optional): one spoken line per line. Leave empty and Claude writes it."
              : "What your recording says (optional), so the animation can follow it."}
            <textarea
              value={s.script}
              onChange={(e) => set({ script: e.target.value })}
              rows={3}
              maxLength={3000}
              placeholder={"The street is still waking up.\nThen, the smell of coffee.\nDawn Roast. Fresh every morning."}
              className="w-full resize-y rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white outline-none focus:border-white/40"
            />
          </label>
        </div>
      )}
      {musicOn && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3 text-sm text-white/70">
            Music
            {sourceButtons(s.musicSource, (v) => set({ musicSource: v }), ["generate", "suno", "upload"], ["ElevenLabs ($0.60/min)", "Suno (≈ $0.06)", "My track"])}
          </div>
          {s.musicSource === "suno" && (
            <p className="text-xs text-white/40">Suno V6 through sunoapi.org (needs its key on the Keys page). The price is an estimate: you&apos;re charged what your credits actually drop.</p>
          )}
          {s.musicSource === "upload" && (
            <>
              {uploadButton("music", s.musicTrack)}
              <p className="text-xs text-white/40">Plays under the voice and loops if it&apos;s shorter than the video. Use music you have the rights to.</p>
            </>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
