"use client";

import { useState } from "react";
import type { ModelCapabilities, ModelPricing } from "@/db/schema";
import type { GenerationView } from "@/lib/generations";
import {
  estimateImageMicros,
  formatUsd,
  IMAGE_ASPECT_LABELS,
  IMAGE_SIZE_LABELS,
  IMAGE_SIZES,
  type ImageSize,
} from "@/lib/pricing";
import { LORA_SCALE_CHOICES } from "@/lib/providers/types";
import { GenerationCard } from "./generation-card";
import { postGeneration, useGenerationStreams } from "./use-generation-streams";

export type ModelOption = {
  id: string;
  name: string;
  description: string | null;
  tier: "budget" | "premium";
  pricing: ModelPricing;
  capabilities: ModelCapabilities;
};

export type CharacterOption = { id: string; name: string; coverUrl: string | null; hasLora: boolean; seedanceAssets?: number };

const field = "rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white";

/** Models that can be used with this character (or with no character). */
function usableFor(models: ModelOption[], character: CharacterOption | undefined) {
  if (!character) return models.filter((m) => !m.capabilities.requiresLora);
  return models.filter((m) => m.capabilities.supportsReferences || (m.capabilities.supportsLora && character.hasLora));
}

/** Best default: the trained LoRA model if the character has one, else a budget model. */
function defaultModel(models: ModelOption[], character: CharacterOption | undefined) {
  const usable = usableFor(models, character);
  if (character?.hasLora) {
    const lora = usable.find((m) => m.capabilities.supportsLora);
    if (lora) return lora.id;
  }
  return usable.find((m) => m.tier === "budget")?.id ?? usable[0]?.id ?? "";
}

export function CreateImage({
  models,
  initial,
  characters,
  initialCharacterId,
}: {
  models: ModelOption[];
  initial: GenerationView[];
  characters: CharacterOption[];
  initialCharacterId: string | null;
}) {
  const { items, add } = useGenerationStreams(initial);
  const [characterId, setCharacterId] = useState<string | null>(initialCharacterId);
  const [modelId, setModelId] = useState(() => defaultModel(models, characters.find((c) => c.id === initialCharacterId)));
  const character = characters.find((c) => c.id === characterId);
  const usableModels = usableFor(models, character);

  function chooseCharacter(id: string) {
    const next = characters.find((c) => c.id === id);
    setCharacterId(next?.id ?? null);
    // Switching character picks the best model for it (its LoRA if trained).
    setModelId(defaultModel(models, next));
  }
  const [prompt, setPrompt] = useState("");
  const [imageSize, setImageSize] = useState<ImageSize>("landscape_4_3");
  const [aspectRatio, setAspectRatio] = useState("1:1");
  const [numImages, setNumImages] = useState(1);
  const [loraScale, setLoraScale] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const model = models.find((m) => m.id === modelId);
  const caps = model?.capabilities ?? {};
  const usesAspect = Boolean(caps.aspectRatios);
  const sizes = (caps.imageSizes ?? Object.keys(IMAGE_SIZES)) as ImageSize[];
  const estimate = model ? estimateImageMicros(model.pricing, usesAspect ? null : imageSize, numImages) : 0;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!model) return;
    setError(null);
    if (model.tier === "premium" && !window.confirm(`${model.name} is a premium model. This will cost about ${formatUsd(estimate)}. Continue?`)) {
      return;
    }
    setSubmitting(true);
    const res = await postGeneration("/api/generations", {
      kind: "image",
      modelId,
      prompt,
      numImages,
      characterId,
      ...(usesAspect ? { aspectRatio } : { imageSize }),
      ...(characterId && caps.supportsLora && loraScale !== 1 ? { loraScale } : {}),
    });
    setSubmitting(false);
    if (res.ok) add(res.generation);
    else setError(res.error);
  }

  if (models.length === 0) {
    return (
      <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
        No image models are available. Set FAL_KEY (or ENABLE_MOCK_PROVIDER=1 for development) and run the seed.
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
          placeholder="Describe the image…"
          className="w-full resize-y rounded-lg border border-white/15 bg-black/30 px-3 py-2 outline-none focus:border-white/40"
        />
        <div className="flex flex-wrap items-end gap-3">
          {characters.length > 0 && (
            <label className="flex flex-col gap-1 text-xs text-white/60">
              Character
              <span className="flex items-center gap-2">
                {character?.coverUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={character.coverUrl} alt="" className="h-8 w-8 rounded object-cover" />
                )}
                <select value={characterId ?? ""} onChange={(e) => chooseCharacter(e.target.value)} className={field}>
                  <option value="">None</option>
                  {characters.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </span>
            </label>
          )}
          <label className="flex flex-col gap-1 text-xs text-white/60">
            Model
            <select value={modelId} onChange={(e) => setModelId(e.target.value)} className={field}>
              {usableModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {m.tier === "premium" ? " · premium" : ""}
                </option>
              ))}
            </select>
          </label>
          {usesAspect ? (
            <label className="flex flex-col gap-1 text-xs text-white/60">
              Aspect ratio
              <select value={aspectRatio} onChange={(e) => setAspectRatio(e.target.value)} className={field}>
                {caps.aspectRatios!.map((r) => (
                  <option key={r} value={r}>
                    {IMAGE_ASPECT_LABELS[r] ?? r}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label className="flex flex-col gap-1 text-xs text-white/60">
              Size
              <select value={imageSize} onChange={(e) => setImageSize(e.target.value as ImageSize)} className={field}>
                {sizes.map((s) => (
                  <option key={s} value={s}>
                    {IMAGE_SIZE_LABELS[s]}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="flex flex-col gap-1 text-xs text-white/60">
            Images
            <select value={numImages} onChange={(e) => setNumImages(Number(e.target.value))} className={field}>
              {Array.from({ length: caps.maxImages ?? 4 }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          {characterId && caps.supportsLora && (
            <label className="flex flex-col gap-1 text-xs text-white/60" title="How strongly the trained likeness is applied. Raise it if the face drifts; lower it if images look stiff or over-baked.">
              Likeness
              <select value={loraScale} onChange={(e) => setLoraScale(Number(e.target.value))} className={field}>
                {LORA_SCALE_CHOICES.map((v) => (
                  <option key={v} value={v}>
                    {v.toFixed(1)}
                    {v === 1 ? " (as trained)" : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="ml-auto flex items-center gap-3">
            <span className="text-sm text-white/60" title="Based on the provider's published price">
              ≈ {formatUsd(estimate)}
            </span>
            <button disabled={submitting || !prompt.trim()} className="rounded-lg bg-white px-4 py-2 font-medium text-black disabled:opacity-50">
              {submitting ? "Starting…" : "Generate"}
            </button>
          </div>
        </div>
        {model?.description && <p className="text-xs text-white/50">{model.description}</p>}
        {characterId && usableModels.length === 0 && (
          <p className="text-xs text-amber-300">No image model that takes reference photos is set up. Add FAL_KEY to use Nano Banana.</p>
        )}
        {character && usableModels.length > 0 && (
          <p className="text-xs text-white/50">
            {model?.capabilities.supportsLora
              ? `Uses ${character.name}'s trained likeness (LoRA).`
              : `Sends ${character.name}'s reference photos with the prompt to keep their face consistent.`}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}
      </form>

      <section className="space-y-3">
        <h2 className="text-sm font-medium text-white/70">Recent images</h2>
        {items.length === 0 && <p className="text-sm text-white/40">Nothing yet. Your first generation will appear here.</p>}
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((g) => (
            <GenerationCard key={g.id} g={g} />
          ))}
        </ul>
      </section>
    </div>
  );
}
