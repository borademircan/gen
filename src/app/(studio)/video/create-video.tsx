"use client";

import { useState } from "react";
import { Card, cn, EmptyState, Icon, IconButton, iconButtonClass, Notice, PromptDock, promptFieldClass, Section, Spinner, Thumb } from "@/components/ui";
import type { ModelPricing } from "@/db/schema";
import type { AssetView, GenerationView } from "@/lib/generations";
import { estimateImageMicros, estimateVideoMicros, formatUsd, SUNO_EST_MICROS } from "@/lib/pricing";
import type { CharacterOption, ModelOption } from "../create-image";
import { GenerationCard } from "../generation-card";
import { AnimationSound, animationSoundIncomplete, animationSoundRequest, initialAnimationSound } from "./animation-sound";
import { postGeneration, useGenerationStreams } from "../use-generation-streams";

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
    if (end && !useStart && caps.supportsEndImage && !characterId) return setError("An end frame needs a start frame too. Add one, or remove the end frame.");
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
      <Notice tone="warning">
        No video models are available. Set FAL_KEY or BYTEPLUS_API_KEY (or ENABLE_MOCK_PROVIDER=1 for development) and run the seed.
      </Notice>
    );
  }

  return (
    <div className="flex flex-col gap-(--space-section)">
      <form onSubmit={submit} className="space-y-4">
        <PromptDock
          tools={
            <>
              <Setting label="Model">
                <CompactSelect value={modelId} onChange={(e) => chooseModel(e.target.value)}>
                  {usableModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                      {m.tier === "premium" ? " · premium" : ""}
                    </option>
                  ))}
                </CompactSelect>
              </Setting>
              {caps.resolutions && (
                <Setting label="Resolution">
                  <CompactSelect value={resolution ?? ""} onChange={(e) => setResolution(e.target.value)}>
                    {caps.resolutions.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </CompactSelect>
                </Setting>
              )}
              {caps.ratios && (
                <Setting label="Aspect ratio">
                  {ratioFromImage ? (
                    <span className="text-caption text-ink-soft">From start image</span>
                  ) : (
                    <CompactSelect value={ratio ?? ""} onChange={(e) => setRatio(e.target.value)}>
                      {caps.ratios.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </CompactSelect>
                  )}
                </Setting>
              )}
              <Setting label="Duration">
                <CompactSelect value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
                  {model &&
                    durationOptions(model).map((d) => (
                      <option key={d} value={d}>
                        {d} s
                      </option>
                    ))}
                </CompactSelect>
              </Setting>
              {caps.supportsAudio && (
                <label className={toggleClass}>
                  <input type="checkbox" checked={audio} onChange={(e) => setAudio(e.target.checked)} className="size-3.5 accent-accent" />
                  {split ? "Voice" : "Sound"}
                </label>
              )}
              {split && (
                <label className={toggleClass}>
                  <input type="checkbox" checked={music} onChange={(e) => setMusic(e.target.checked)} className="size-3.5 accent-accent" />
                  Music
                </label>
              )}
            </>
          }
          submit={
            <div className="flex items-center gap-3">
              <span className="font-mono text-caption tabular-nums text-ink-muted" title="Based on the provider's published price">
                ≈ {formatUsd(estimate)}
              </span>
              <IconButton
                type="submit"
                icon="sparkles"
                label={submitting ? "Starting…" : "Generate"}
                variant="flare"
                size="lg"
                busy={submitting}
                disabled={submitting || !prompt.trim() || !model || (split && animationSoundIncomplete(sound, voiceOn, musicOn))}
              />
            </div>
          }
        >
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={3}
            maxLength={2000}
            aria-label="Prompt"
            placeholder={useStart ? "Describe the motion and what happens next…" : "Describe the video…"}
            className={promptFieldClass}
          />
        </PromptDock>
        {model?.description && <p className="px-2 text-caption text-ink-muted">{model.description}</p>}

        {characters.length > 0 && (
          <Card surface="sunken" className="flex flex-wrap items-center gap-3">
            <Setting label="Character">
              <CompactSelect value={characterId ?? ""} onChange={(e) => chooseCharacter(e.target.value)}>
                <option value="">None</option>
                {characters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </CompactSelect>
            </Setting>
            {character?.coverUrl && <Thumb src={character.coverUrl} className="size-10" />}
            {character && assetRefs && (
              <p className="text-caption text-ink-muted">
                Sends {character.name}&apos;s {character.seedanceAssets} authorized BytePlus portrait asset
                {character.seedanceAssets === 1 ? "" : "s"} to {model?.name} as references (no keyframe).
              </p>
            )}
            {character && !assetRefs && keyframe && (
              <p className="text-caption text-ink-muted">
                First makes a keyframe of {character.name} with {keyframe.name} (≈ <span className="font-mono tabular-nums">{formatUsd(keyframeEstimate)}</span>), then animates it.
                {character.seedanceAssets ? "" : " Seedance needs the character's BytePlus asset ids (character page)."}
              </p>
            )}
          </Card>
        )}

        {caps.supportsStartImage && !characterId && (
          <Card surface="sunken" className="space-y-3">
            <FramePicker
              label="Start frame (optional)"
              frame={start}
              onChange={setStart}
              library={libraryImages}
              uploading={uploading === "start"}
              onUpload={(f) => upload(f, "start")}
            />
            {caps.startImageNote && <p className="text-caption text-ink-muted">{caps.startImageNote}</p>}
            {caps.supportsEndImage && (
              <FramePicker label="End frame (optional)" frame={end} onChange={setEnd} library={libraryImages} uploading={uploading === "end"} onUpload={(f) => upload(f, "end")} />
            )}
          </Card>
        )}

        {split && (
          <AnimationSound voiceModels={voiceModels} voiceOn={voiceOn} musicOn={musicOn} value={sound} onChange={setSound} duration={duration} />
        )}
        {error && <Notice tone="danger">{error}</Notice>}
      </form>

      <Section title="Recent videos">
        {items.length === 0 ? (
          <EmptyState icon="video" title="Nothing yet.">
            Your first video will appear here.
          </EmptyState>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((g) => (
              <GenerationCard key={g.id} g={g} />
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

const toggleClass = "glass-1 inline-flex h-8 cursor-pointer items-center gap-2 rounded-full px-3 text-caption text-ink-soft hover:text-ink";

/** A labelled setting in the prompt dock's tools row. */
function Setting({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex items-center gap-2 text-caption text-ink-muted">
      {label}
      {children}
    </label>
  );
}

/** A small pill-shaped select for the prompt dock. */
function CompactSelect({ children, ...rest }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="relative flex min-w-0 items-center">
      <select
        className="h-8 max-w-56 cursor-pointer appearance-none truncate rounded-full border border-line-strong bg-surface-1/80 pr-8 pl-3 text-caption text-ink outline-none transition-colors duration-(--dur-fast) hover:bg-surface-2 focus:border-line-focus disabled:opacity-50"
        {...rest}
      >
        {children}
      </select>
      <Icon name="chevronDown" className="pointer-events-none absolute right-2.5 size-3.5 text-ink-muted" />
    </span>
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
  const uploadText = uploading ? "Uploading…" : "Upload image";
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-body text-ink-soft">{label}</span>
        {frame ? (
          <span className="flex items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={frame.url} alt={`Selected ${label.toLowerCase()}`} className="size-12 rounded-control border border-line object-cover" />
            <IconButton icon="x" label="Remove" variant="ghost" size="sm" onClick={() => onChange(null)} />
          </span>
        ) : (
          <span className="flex items-center gap-1.5">
            <label data-tip={uploadText} className={cn(iconButtonClass({ variant: "glass", size: "sm" }), "cursor-pointer")}>
              <span className="sr-only">{uploadText}</span>
              {uploading ? <Spinner className="size-3.5" /> : <Icon name="upload" className="size-3.5" />}
              <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={uploading} onChange={(e) => e.target.files?.[0] && onUpload(e.target.files[0])} />
            </label>
            <IconButton
              icon={picking ? "x" : "library"}
              label={picking ? "Close library" : "Pick from library"}
              variant={picking ? "primary" : "glass"}
              size="sm"
              onClick={() => setPicking((p) => !p)}
            />
          </span>
        )}
      </div>
      {picking && !frame && (
        <ul className="grid grid-cols-4 gap-2 sm:grid-cols-8">
          {library.length === 0 && <li className="col-span-full text-caption text-ink-faint">No images in the library yet.</li>}
          {library.map((a) => (
            <li key={a.id}>
              <button
                type="button"
                onClick={() => {
                  onChange(a);
                  setPicking(false);
                }}
                className="block overflow-hidden rounded-control border border-line transition-colors duration-(--dur-fast) hover:border-accent"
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
