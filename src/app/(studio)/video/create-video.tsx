"use client";

import { useState } from "react";
import type { ModelPricing } from "@/db/schema";
import type { AssetView, GenerationView } from "@/lib/generations";
import { estimateImageMicros, estimateVideoMicros, formatUsd, SUNO_EST_MICROS } from "@/lib/pricing";
import type { CharacterOption, ModelOption } from "../create-image";
import { GenerationCard } from "../generation-card";
import { AnimationSound, animationSoundIncomplete, animationSoundRequest, initialAnimationSound } from "./animation-sound";
import { postGeneration, useGenerationStreams } from "../use-generation-streams";

const field = "rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white";

function durationOptions(m: ModelOption): number[] {
  const c = m.capabilities;
  if (c.durations) return c.durations;
  const min = c.minDuration ?? 1;
  const max = c.maxDuration ?? 10;
  return Array.from({ length: max - min + 1 }, (_, i) => min + i);
}

/** Settings valid for this model, keeping the current ones where it supports them. */
function snap(
  m: ModelOption | undefined,
  cur: { resolution?: string | null; ratio?: string | null; duration?: number } = {},
) {
  const c = m?.capabilities ?? {};
  const opts = m ? durationOptions(m) : [5];
  const d = cur.duration ?? 5;
  return {
    resolution: c.resolutions ? (cur.resolution && c.resolutions.includes(cur.resolution) ? cur.resolution : c.resolutions[0]) : null,
    ratio: c.ratios ? (cur.ratio && c.ratios.includes(cur.ratio) ? cur.ratio : c.ratios[0]) : null,
    duration: opts.includes(d) ? d : opts.reduce((a, b) => (Math.abs(b - 5) < Math.abs(a - 5) ? b : a)),
  };
}

/**
 * Character videos need image-to-video from a provider that accepts photos of people, or (Seedance)
 * a character with authorized BytePlus portrait assets, which are sent instead of a keyframe.
 */
const viaAssets = (m: ModelOption | undefined, c: CharacterOption | undefined) =>
  Boolean(m?.capabilities.rejectsFaces && (c?.seedanceAssets ?? 0) > 0);
const takesCharacter = (m: ModelOption, c: CharacterOption | undefined) =>
  Boolean(m.capabilities.supportsStartImage && (!m.capabilities.rejectsFaces || viaAssets(m, c)));

function defaultVideoModel(models: ModelOption[], character: CharacterOption | undefined) {
  const usable = character ? models.filter((m) => takesCharacter(m, character)) : models;
  return usable.find((m) => m.tier === "budget")?.id ?? usable[0]?.id ?? "";
}

export function CreateVideo({
  models,
  initial,
  libraryImages,
  initialStart,
  characters,
  initialCharacterId,
  keyframe,
  voiceModels,
}: {
  models: ModelOption[];
  /** Text-to-speech models, for Animation's voice-over. */
  voiceModels: ModelOption[];
  initial: GenerationView[];
  libraryImages: AssetView[];
  initialStart: AssetView | null;
  characters: CharacterOption[];
  initialCharacterId: string | null;
  keyframe: { name: string; pricing: ModelPricing } | null;
}) {
  const { items, add } = useGenerationStreams(initial);
  const [characterId, setCharacterId] = useState<string | null>(initialCharacterId);
  const [modelId, setModelId] = useState(() =>
    defaultVideoModel(models, characters.find((c) => c.id === initialCharacterId)),
  );
  const model = models.find((m) => m.id === modelId);
  const caps = model?.capabilities ?? {};
  const character = characters.find((c) => c.id === characterId);
  const usableModels = character ? models.filter((m) => takesCharacter(m, character)) : models;
  const assetRefs = viaAssets(model, character);

  const [prompt, setPrompt] = useState("");
  const [resolution, setResolution] = useState<string | null>(() => snap(model).resolution);
  const [ratio, setRatio] = useState<string | null>(() => snap(model).ratio);
  const [duration, setDuration] = useState(() => snap(model).duration);
  const [audio, setAudio] = useState(true);
  const [sound, setSound] = useState(() => initialAnimationSound(voiceModels));
  const [music, setMusic] = useState(true);
  const [start, setStart] = useState<AssetView | null>(initialStart);
  const [end, setEnd] = useState<AssetView | null>(null);
  const [uploading, setUploading] = useState<"start" | "end" | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Switching model keeps settings the new model supports and resets the rest.
  function chooseModel(id: string) {
    const next = models.find((m) => m.id === id);
    setModelId(id);
    const s = snap(next, { resolution, ratio, duration });
    setResolution(s.resolution);
    setRatio(s.ratio);
    setDuration(s.duration);
  }

  function chooseCharacter(id: string) {
    const next = id || null;
    setCharacterId(next);
    if (next) {
      setStart(null);
      setEnd(null);
      const c = characters.find((x) => x.id === next);
      if (!model || !takesCharacter(model, c)) chooseModel(defaultVideoModel(models, c));
    }
  }

  const useStart = Boolean(!characterId && start && caps.supportsStartImage);
  // With a character, the chosen ratio shapes the keyframe, which then sets the video's ratio.
  const ratioFromImage = useStart && caps.startImageForcesRatio;
  const effectiveRatio = ratioFromImage ? null : ratio;
  // Animation: "Sound" becomes two switches, Voice (the audio state) and Music.
  const split = Boolean(caps.supportsAudio && caps.supportsVoiceScript);
  const voiceOn = Boolean(caps.supportsAudio && audio);
  const musicOn = split && music;
  const effectiveAudio = voiceOn || musicOn;
  let videoEstimate = 0;
  try {
    if (model) {
      const estRatio = characterId && !assetRefs && caps.startImageForcesRatio ? null : effectiveRatio;
      videoEstimate = estimateVideoMicros(model.pricing, caps, {
        resolution,
        ratio: estRatio,
        duration,
        audio: split ? voiceOn && sound.voiceSource === "generate" : effectiveAudio,
        music: musicOn && sound.musicSource === "generate",
      }) + (musicOn && sound.musicSource === "suno" ? SUNO_EST_MICROS : 0);
    }
  } catch {
    videoEstimate = 0; // settings not ready yet (just switched model)
  }
  const keyframeEstimate = characterId && !assetRefs && keyframe ? estimateImageMicros(keyframe.pricing, null, 1) : 0;
  const estimate = videoEstimate + keyframeEstimate;

  async function upload(file: File, slot: "start" | "end") {
    setError(null);
    setUploading(slot);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/uploads", { method: "POST", body });
      const data = await res.json();
      if (!res.ok) setError(data.error ?? "Upload failed");
      else (slot === "start" ? setStart : setEnd)(data.asset as AssetView);
    } catch {
      setError("Upload failed. Check your connection and try again.");
    } finally {
      setUploading(null);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!model) return;
    setError(null);
    if (model.tier === "premium" && !window.confirm(`${model.name} is a premium model. This will cost about ${formatUsd(estimate)}. Continue?`)) {
      return;
    }
    setSubmitting(true);
    const res = await postGeneration("/api/generations", {
      kind: "video",
      modelId,
      prompt,
      resolution,
      ratio: effectiveRatio,
      duration,
      generateAudio: effectiveAudio,
      startAssetId: useStart ? start!.id : null,
      endAssetId: useStart && end && caps.supportsEndImage ? end.id : null,
      characterId,
      ...(split ? { voiceOver: voiceOn, music: musicOn, ...animationSoundRequest(sound, voiceOn, musicOn) } : {}),
    });
    setSubmitting(false);
    if (res.ok) add(res.generation);
    else setError(res.error);
  }

  if (models.length === 0) {
    return (
      <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
        No video models are available. Set FAL_KEY or BYTEPLUS_API_KEY (or ENABLE_MOCK_PROVIDER=1 for development) and run the seed.
      </p>
    );
  }

  return (
    <div className="space-y-8">
      <form onSubmit={submit} className="space-y-4 rounded-xl border border-white/10 bg-white/5 p-5">
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={3}
          maxLength={2000}
          aria-label="Prompt"
          placeholder={useStart ? "Describe the motion and what happens next…" : "Describe the video…"}
          className="w-full resize-y rounded-lg border border-white/15 bg-black/30 px-3 py-2 outline-none focus:border-white/40"
        />

        {characters.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-white/10 p-3 text-sm">
            <label className="flex items-center gap-2 text-white/70">
              Character
              <select value={characterId ?? ""} onChange={(e) => chooseCharacter(e.target.value)} className={field}>
                <option value="">None</option>
                {characters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            {character?.coverUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={character.coverUrl} alt="" className="h-10 w-10 rounded object-cover" />
            )}
            {character && assetRefs && (
              <p className="text-xs text-white/50">
                Sends {character.name}&apos;s {character.seedanceAssets} authorized BytePlus portrait asset
                {character.seedanceAssets === 1 ? "" : "s"} to {model?.name} as references (no keyframe).
              </p>
            )}
            {character && !assetRefs && keyframe && (
              <p className="text-xs text-white/50">
                First makes a keyframe of {character.name} with {keyframe.name} (≈ {formatUsd(keyframeEstimate)}), then animates it.
                {character.seedanceAssets ? "" : " Seedance needs the character's BytePlus asset ids (character page)."}
              </p>
            )}
          </div>
        )}

        {caps.supportsStartImage && !characterId && (
          <div className="space-y-2 rounded-lg border border-white/10 p-3">
            <FramePicker
              label="Start frame (optional)"
              frame={start}
              onChange={(a) => {
                setStart(a);
                if (!a) setEnd(null);
              }}
              library={libraryImages}
              uploading={uploading === "start"}
              onUpload={(f) => upload(f, "start")}
            />
            {caps.startImageNote && <p className="text-xs text-white/50">{caps.startImageNote}</p>}
            {caps.supportsEndImage && start && (
              <FramePicker label="End frame (optional)" frame={end} onChange={setEnd} library={libraryImages} uploading={uploading === "end"} onUpload={(f) => upload(f, "end")} />
            )}
          </div>
        )}

        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-white/60">
            Model
            <select value={modelId} onChange={(e) => chooseModel(e.target.value)} className={field}>
              {usableModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {m.tier === "premium" ? " · premium" : ""}
                </option>
              ))}
            </select>
          </label>
          {caps.resolutions && (
            <label className="flex flex-col gap-1 text-xs text-white/60">
              Resolution
              <select value={resolution ?? ""} onChange={(e) => setResolution(e.target.value)} className={field}>
                {caps.resolutions.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
          )}
          {caps.ratios && (
            <label className="flex flex-col gap-1 text-xs text-white/60">
              Aspect ratio
              {ratioFromImage ? (
                <span className="py-1.5 text-sm text-white/70">From start image</span>
              ) : (
                <select value={ratio ?? ""} onChange={(e) => setRatio(e.target.value)} className={field}>
                  {caps.ratios.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              )}
            </label>
          )}
          <label className="flex flex-col gap-1 text-xs text-white/60">
            Duration
            <select value={duration} onChange={(e) => setDuration(Number(e.target.value))} className={field}>
              {model &&
                durationOptions(model).map((d) => (
                  <option key={d} value={d}>
                    {d} s
                  </option>
                ))}
            </select>
          </label>
          {caps.supportsAudio && (
            <label className="flex items-center gap-2 pb-2 text-sm text-white/80">
              <input type="checkbox" checked={audio} onChange={(e) => setAudio(e.target.checked)} />
              {split ? "Voice" : "Sound"}
            </label>
          )}
          {split && (
            <label className="flex items-center gap-2 pb-2 text-sm text-white/80">
              <input type="checkbox" checked={music} onChange={(e) => setMusic(e.target.checked)} />
              Music
            </label>
          )}
          <div className="ml-auto flex items-center gap-3">
            <span className="text-sm text-white/60" title="Based on the provider's published price">
              ≈ {formatUsd(estimate)}
            </span>
            <button disabled={submitting || !prompt.trim() || !model || (split && animationSoundIncomplete(sound, voiceOn, musicOn))} className="rounded-lg bg-white px-4 py-2 font-medium text-black disabled:opacity-50">
              {submitting ? "Starting…" : "Generate"}
            </button>
          </div>
        </div>
        {split && (
          <AnimationSound voiceModels={voiceModels} voiceOn={voiceOn} musicOn={musicOn} value={sound} onChange={setSound} duration={duration} />
        )}
        {model?.description && <p className="text-xs text-white/50">{model.description}</p>}
        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}
      </form>

      <section className="space-y-3">
        <h2 className="text-sm font-medium text-white/70">Recent videos</h2>
        {items.length === 0 && <p className="text-sm text-white/40">Nothing yet. Your first video will appear here.</p>}
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((g) => (
            <GenerationCard key={g.id} g={g} />
          ))}
        </ul>
      </section>
    </div>
  );
}

/** A start or end frame: upload one, or pick one from the library. */
function FramePicker({
  label,
  frame,
  onChange,
  library,
  uploading,
  onUpload,
}: {
  label: string;
  frame: AssetView | null;
  onChange: (a: AssetView | null) => void;
  library: AssetView[];
  uploading: boolean;
  onUpload: (f: File) => void;
}) {
  const [picking, setPicking] = useState(false);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="text-white/70">{label}</span>
        {frame ? (
          <span className="flex items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={frame.url} alt={`Selected ${label.toLowerCase()}`} className="h-12 w-12 rounded object-cover" />
            <button type="button" onClick={() => onChange(null)} className="rounded-md border border-white/15 px-2 py-1 text-xs hover:bg-white/10">
              Remove
            </button>
          </span>
        ) : (
          <>
            <label className="cursor-pointer rounded-md border border-white/15 px-2 py-1 text-xs hover:bg-white/10">
              {uploading ? "Uploading…" : "Upload image"}
              <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={uploading} onChange={(e) => e.target.files?.[0] && onUpload(e.target.files[0])} />
            </label>
            <button type="button" onClick={() => setPicking((p) => !p)} className="rounded-md border border-white/15 px-2 py-1 text-xs hover:bg-white/10">
              {picking ? "Close library" : "Pick from library"}
            </button>
          </>
        )}
      </div>
      {picking && !frame && (
        <ul className="grid grid-cols-4 gap-2 sm:grid-cols-8">
          {library.length === 0 && <li className="col-span-full text-xs text-white/40">No images in the library yet.</li>}
          {library.map((a) => (
            <li key={a.id}>
              <button
                type="button"
                onClick={() => {
                  onChange(a);
                  setPicking(false);
                }}
                className="block overflow-hidden rounded border border-white/10 hover:border-white/50"
                aria-label={`Use this image as the ${label.toLowerCase().replace(" (optional)", "")}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={a.url} alt="" className="aspect-square w-full object-cover" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
