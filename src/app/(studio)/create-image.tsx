"use client";

import { useState } from "react";
import { EmptyState, Icon, IconButton, Notice, PromptDock, promptFieldClass, Section, Thumb } from "@/components/ui";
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
      <Notice tone="warning">
        No image models are available. Set FAL_KEY (or ENABLE_MOCK_PROVIDER=1 for development) and run the seed.
      </Notice>
    );
  }

  return (
    <div className="flex flex-col gap-(--space-section)">
      <form onSubmit={submit} className="space-y-3">
        <PromptDock
          tools={
            <>
              {characters.length > 0 && (
                <Setting label="Character">
                  {character?.coverUrl && <Thumb src={character.coverUrl} round className="size-7" />}
                  <CompactSelect value={characterId ?? ""} onChange={(e) => chooseCharacter(e.target.value)}>
                    <option value="">None</option>
                    {characters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </CompactSelect>
                </Setting>
              )}
              <Setting label="Model">
                <CompactSelect value={modelId} onChange={(e) => setModelId(e.target.value)}>
                  {usableModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                      {m.tier === "premium" ? " · premium" : ""}
                    </option>
                  ))}
                </CompactSelect>
              </Setting>
              {usesAspect ? (
                <Setting label="Aspect ratio">
                  <CompactSelect value={aspectRatio} onChange={(e) => setAspectRatio(e.target.value)}>
                    {caps.aspectRatios!.map((r) => (
                      <option key={r} value={r}>
                        {IMAGE_ASPECT_LABELS[r] ?? r}
                      </option>
                    ))}
                  </CompactSelect>
                </Setting>
              ) : (
                <Setting label="Size">
                  <CompactSelect value={imageSize} onChange={(e) => setImageSize(e.target.value as ImageSize)}>
                    {sizes.map((s) => (
                      <option key={s} value={s}>
                        {IMAGE_SIZE_LABELS[s]}
                      </option>
                    ))}
                  </CompactSelect>
                </Setting>
              )}
              <Setting label="Images">
                <CompactSelect value={numImages} onChange={(e) => setNumImages(Number(e.target.value))}>
                  {Array.from({ length: caps.maxImages ?? 4 }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </CompactSelect>
              </Setting>
              {characterId && caps.supportsLora && (
                <Setting label="Likeness" title="How strongly the trained likeness is applied. Raise it if the face drifts; lower it if images look stiff or over-baked.">
                  <CompactSelect value={loraScale} onChange={(e) => setLoraScale(Number(e.target.value))}>
                    {LORA_SCALE_CHOICES.map((v) => (
                      <option key={v} value={v}>
                        {v.toFixed(1)}
                        {v === 1 ? " (as trained)" : ""}
                      </option>
                    ))}
                  </CompactSelect>
                </Setting>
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
                disabled={submitting || !prompt.trim()}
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
            placeholder="Describe the image…"
            className={promptFieldClass}
          />
        </PromptDock>
        <div className="space-y-2 px-2">
          {model?.description && <p className="text-caption text-ink-muted">{model.description}</p>}
          {characterId && usableModels.length === 0 && (
            <Notice tone="warning">No image model that takes reference photos is set up. Add FAL_KEY to use Nano Banana.</Notice>
          )}
          {character && usableModels.length > 0 && (
            <p className="text-caption text-ink-muted">
              {model?.capabilities.supportsLora
                ? `Uses ${character.name}'s trained likeness (LoRA).`
                : `Sends ${character.name}'s reference photos with the prompt to keep their face consistent.`}
            </p>
          )}
          {error && <Notice tone="danger">{error}</Notice>}
        </div>
      </form>

      <Section title="Recent images">
        {items.length === 0 ? (
          <EmptyState icon="image" title="Nothing yet.">
            Your first generation will appear here.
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

/** A labelled setting in the prompt dock's tools row. */
function Setting({ label, title, children }: { label: string; title?: string; children: React.ReactNode }) {
  return (
    <label className="flex items-center gap-2 text-caption text-ink-muted" title={title}>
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
