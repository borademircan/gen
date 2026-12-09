"use client";

import { useState } from "react";
import { Card, Chip, cn, Field, Icon, iconButtonClass, Notice, Select, Spinner, Textarea } from "@/components/ui";
import type { AssetView } from "@/lib/generations";
import type { ModelOption } from "../create-image";
import { VoicePreview } from "../voice-preview";

// Animation's sound settings: who speaks (a generated voice you pick, or your own recording), the
// lines (your script, or Claude's), and the music (ElevenLabs, Suno, or your own track).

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
    <div className="flex flex-wrap gap-1.5">
      {options.map((v, i) => (
        <Chip key={v} selected={current === v} onClick={() => pick(v)}>
          {labels[i]}
        </Chip>
      ))}
    </div>
  );

  const uploadButton = (which: "voice" | "music", track: AssetView | null) => {
    const text = uploading === which ? "Uploading…" : track ? "Replace file" : "Upload audio";
    return (
      <div className="flex items-center gap-2 text-caption">
        <label data-tip={text} className={cn(iconButtonClass({ variant: "glass", size: "sm" }), "cursor-pointer")}>
          <span className="sr-only">{text}</span>
          {uploading === which ? <Spinner className="size-3.5" /> : <Icon name={track ? "replace" : "upload"} className="size-3.5" />}
          <input type="file" accept="audio/*" className="sr-only" disabled={uploading !== null} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0], which)} />
        </label>
        {track && <span className="text-success">{track.durationS ? `${track.durationS} s track ready` : "Track ready"}</span>}
      </div>
    );
  };

  return (
    <Card surface="sunken" className="space-y-5">
      {voiceOn && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3 text-body font-medium text-ink">
            Voice-over
            {sourceButtons(s.voiceSource, (v) => set({ voiceSource: v }), ["generate", "upload"], ["Generated voice", "My recording"])}
          </div>
          {s.voiceSource === "generate" ? (
            voiceModels.length ? (
              <div className="flex flex-wrap items-end gap-3">
                <Field label="Voice model" className="w-56">
                  <Select
                    value={s.voiceModelId}
                    onChange={(e) => set({ voiceModelId: e.target.value, voice: voiceModels.find((m) => m.id === e.target.value)?.capabilities.voices?.[0]?.id ?? "" })}
                  >
                    {voiceModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Voice" className="w-56">
                  <Select value={s.voice} onChange={(e) => set({ voice: e.target.value })}>
                    {(voiceModel?.capabilities.voices ?? []).map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <span className="pb-1.5">
                  <VoicePreview voiceModelId={s.voiceModelId} voice={s.voice} />
                </span>
              </div>
            ) : (
              <Notice tone="warning">No voice model is set up. Add an ElevenLabs or fal key on the Keys page.</Notice>
            )
          ) : (
            <>
              {uploadButton("voice", s.voiceTrack)}
              <p className="text-caption text-ink-faint">Plays from the start, up to {duration} s. Your voices made in ElevenLabs (cloned or designed) are in the Voice list under Generated voice.</p>
            </>
          )}
          <Field
            label={
              s.voiceSource === "generate"
                ? "Script (optional): one spoken line per line. Leave empty and Claude writes it."
                : "What your recording says (optional), so the animation can follow it."
            }
          >
            <Textarea
              value={s.script}
              onChange={(e) => set({ script: e.target.value })}
              rows={3}
              maxLength={3000}
              placeholder={"The street is still waking up.\nThen, the smell of coffee.\nDawn Roast. Fresh every morning."}
            />
          </Field>
        </div>
      )}
      {musicOn && (
        <div className={cn("space-y-3", voiceOn && "border-t border-line pt-5")}>
          <div className="flex flex-wrap items-center gap-3 text-body font-medium text-ink">
            Music
            {sourceButtons(s.musicSource, (v) => set({ musicSource: v }), ["generate", "suno", "upload"], ["ElevenLabs ($0.60/min)", "Suno (≈ $0.06)", "My track"])}
          </div>
          {s.musicSource === "suno" && (
            <p className="text-caption text-ink-faint">Suno V6 through sunoapi.org (needs its key on the Keys page). The price is an estimate: you&apos;re charged what your credits actually drop.</p>
          )}
          {s.musicSource === "upload" && (
            <>
              {uploadButton("music", s.musicTrack)}
              <p className="text-caption text-ink-faint">Plays under the voice and loops if it&apos;s shorter than the video. Use music you have the rights to.</p>
            </>
          )}
        </div>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
    </Card>
  );
}
