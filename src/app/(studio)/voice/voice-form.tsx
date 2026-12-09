"use client";

import { useMemo, useState } from "react";
import { EmptyState, Field, Icon, IconButton, IconLink, iconButtonClass, Input, Notice, PromptDock, promptFieldClass, Select, Slider as RangeInput } from "@/components/ui";
import type { GenerationView } from "@/lib/generations";
import { formatUsd, MICROS } from "@/lib/pricing";
import { CancelJobButton } from "../cancel-job-button";
import { Spinner } from "../generation-card";
import { postGeneration, useGenerationStreams } from "../use-generation-streams";
import { VoicePreview } from "../voice-preview";

export type VoiceModel = {
  id: string;
  name: string;
  description: string | null;
  usdPerKchar: number;
  voices: { id: string; label: string }[];
  maxChars: number;
  speed: { min: number; max: number };
  /** ElevenLabs direct: stability, similarity and style can be set. */
  voiceSettings: boolean;
  stabilityStep: number;
};

// ElevenLabs' own defaults.
const DEFAULTS = { stability: 0.5, similarity: 0.75, style: 0 };


function Slider({
  label,
  value,
  onChange,
  min,
  max,
  step,
  left,
  right,
  shown,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step: number;
  left: string;
  right: string;
  shown: string;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="flex justify-between text-caption font-medium text-ink-muted">
        {label}
        <span className="font-mono tabular-nums text-ink">{shown}</span>
      </span>
      <RangeInput min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="flex justify-between text-micro text-ink-faint">
        <span>{left}</span>
        <span>{right}</span>
      </span>
    </label>
  );
}

export function VoiceForm({ models, initial }: { models: VoiceModel[]; initial: GenerationView[] }) {
  const { items, add } = useGenerationStreams(initial);
  const [modelId, setModelId] = useState(models[0]?.id ?? "");
  const model = models.find((m) => m.id === modelId);
  const [voice, setVoice] = useState(models[0]?.voices[0]?.id ?? "");
  const [search, setSearch] = useState("");
  const [text, setText] = useState("");
  const [speed, setSpeed] = useState(1);
  const [stability, setStability] = useState(DEFAULTS.stability);
  const [similarity, setSimilarity] = useState(DEFAULTS.similarity);
  const [style, setStyle] = useState(DEFAULTS.style);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Voice names for the history, across every model.
  const voiceNames = useMemo(() => {
    const m = new Map<string, string>();
    for (const x of models) for (const v of x.voices) m.set(`${x.id}:${v.id}`, v.label);
    return m;
  }, [models]);

  const voices = model?.voices ?? [];
  const q = search.trim().toLowerCase();
  const shownVoices = q ? voices.filter((v) => v.label.toLowerCase().includes(q) || v.id.toLowerCase().includes(q)) : voices;
  const chars = text.length;
  const max = model?.maxChars ?? 3000;
  const tooLong = chars > max;
  const estimate = model ? Math.round((chars / 1000) * model.usdPerKchar * MICROS) : 0;

  function pickModel(id: string) {
    const m = models.find((x) => x.id === id);
    setModelId(id);
    setSearch("");
    if (!m) return;
    if (!m.voices.some((v) => v.id === voice)) setVoice(m.voices[0]?.id ?? "");
    setSpeed((s) => Math.min(m.speed.max, Math.max(m.speed.min, s)));
    if (m.stabilityStep >= 0.5) setStability((s) => Math.round(s * 2) / 2);
  }

  async function generate(e: React.FormEvent) {
    e.preventDefault();
    if (!model || !text.trim() || !voice || tooLong) return;
    setError(null);
    setBusy(true);
    const res = await postGeneration("/api/voices", {
      text,
      voiceModelId: model.id,
      voice,
      speed,
      ...(model.voiceSettings ? { stability, similarity, style } : {}),
    });
    setBusy(false);
    if (res.ok) add(res.generation);
    else setError(res.error);
  }

  if (models.length === 0) {
    return (
      <Notice tone="warning">
        No voice model is available. Add an ElevenLabs or fal key on the Keys page (or ENABLE_MOCK_PROVIDER=1 for development).
      </Notice>
    );
  }

  return (
    <form onSubmit={generate} className="grid gap-(--space-section) lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-(--space-section)">
        <div className="space-y-3">
          <PromptDock
            label="Script"
            tools={
              <>
                <span className={`font-mono text-caption tabular-nums ${tooLong ? "text-danger" : "text-ink-muted"}`}>
                  {chars.toLocaleString()} / {max.toLocaleString()} characters
                </span>
                {model && (
                  <span className="font-mono text-caption tabular-nums text-ink-muted" title={`${model.name}: ${formatUsd(Math.round(model.usdPerKchar * MICROS))} per 1,000 characters`}>
                    {chars > 0 ? `About ${formatUsd(estimate)}` : `${formatUsd(Math.round(model.usdPerKchar * MICROS))} per 1,000 characters`}
                  </span>
                )}
              </>
            }
            submit={
              <div className="flex items-center gap-2">
                {text && <IconButton icon="x" label="Clear the text" variant="ghost" onClick={() => setText("")} />}
                <IconButton
                  type="submit"
                  icon="sparkles"
                  label="Generate speech"
                  variant="flare"
                  size="lg"
                  busy={busy}
                  disabled={busy || !text.trim() || !voice || tooLong}
                />
              </div>
            }
          >
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={14}
              placeholder="Type or paste what the voice should say…"
              aria-label="Script"
              className={`${promptFieldClass} block resize-y`}
            />
          </PromptDock>
          {error && <Notice tone="danger">{error}</Notice>}
        </div>

        <section aria-labelledby="voice-history" className="space-y-4">
          <h2 id="voice-history" className="text-title font-medium text-ink">
            History
          </h2>
          {items.length === 0 ? (
            <EmptyState icon="mic" title="Nothing yet.">
              Speech you make shows up here.
            </EmptyState>
          ) : (
            <ul className="space-y-3">
              {items.map((g) => (
                <HistoryItem key={g.id} g={g} voiceName={voiceNames.get(`${g.modelId}:${String(g.inputs.voice ?? "")}`) ?? String(g.inputs.voice ?? "")} />
              ))}
            </ul>
          )}
        </section>
      </div>

      <aside className="h-fit space-y-5 rounded-card border border-line bg-surface-2 p-(--space-card) shadow-card lg:sticky lg:top-4">
        <Field label="Model" hint={model?.description || undefined}>
          <Select value={modelId} onChange={(e) => pickModel(e.target.value)}>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </Select>
        </Field>

        <div className="space-y-1.5">
          <span className="text-caption font-medium text-ink-muted">Voice</span>
          {voices.length === 0 ? (
            <>
              <Input value={voice} onChange={(e) => setVoice(e.target.value.trim())} placeholder="Voice ID" aria-label="Voice ID" />
              <span className="block text-caption text-ink-faint">Couldn&apos;t load this account&apos;s voices. Paste a voice ID from ElevenLabs.</span>
            </>
          ) : (
            <>
              <Input icon="search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`Search ${voices.length} voices`} aria-label="Search voices" />
              <ul role="listbox" aria-label="Voices" className="max-h-72 overflow-y-auto rounded-control border border-line bg-surface-1 p-1">
                {shownVoices.length === 0 && <li className="px-3 py-2 text-caption text-ink-faint">No voice matches.</li>}
                {shownVoices.map((v) => (
                  <li
                    key={v.id}
                    role="option"
                    aria-selected={v.id === voice}
                    tabIndex={0}
                    onClick={() => setVoice(v.id)}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setVoice(v.id);
                      }
                    }}
                    className={`flex cursor-pointer items-center gap-2 rounded-chip py-0.5 pr-0.5 pl-2.5 text-body outline-none transition-colors duration-(--dur-fast) focus-visible:bg-surface-3 ${v.id === voice ? "bg-accent-soft text-ink" : "text-ink-soft hover:bg-surface-3"}`}
                  >
                    <span className="min-w-0 flex-1 truncate" title={v.label}>
                      {v.label}
                    </span>
                    <VoicePreview voiceModelId={modelId} voice={v.id} compact />
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>

        {model && (
          <Slider
            label="Speed"
            value={speed}
            onChange={setSpeed}
            min={model.speed.min}
            max={model.speed.max}
            step={0.05}
            left="Slower"
            right="Faster"
            shown={`${speed.toFixed(2)}×`}
          />
        )}

        {model?.voiceSettings && (
          <div className="space-y-4 border-t border-line pt-4">
            <div className="flex items-center justify-between">
              <span className="text-caption font-medium text-ink-muted">Voice settings</span>
              <IconButton
                icon="refresh"
                label="Reset to defaults"
                tip="end"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setStability(DEFAULTS.stability);
                  setSimilarity(DEFAULTS.similarity);
                  setStyle(DEFAULTS.style);
                }}
              />
            </div>
            <Slider
              label="Stability"
              value={stability}
              onChange={setStability}
              min={0}
              max={1}
              step={model.stabilityStep}
              left="More expressive"
              right="More stable"
              shown={`${Math.round(stability * 100)}%`}
            />
            <Slider
              label="Similarity"
              value={similarity}
              onChange={setSimilarity}
              min={0}
              max={1}
              step={0.05}
              left="Low"
              right="High"
              shown={`${Math.round(similarity * 100)}%`}
            />
            <Slider
              label="Style exaggeration"
              value={style}
              onChange={setStyle}
              min={0}
              max={1}
              step={0.05}
              left="None"
              right="Exaggerated"
              shown={`${Math.round(style * 100)}%`}
            />
          </div>
        )}
      </aside>
    </form>
  );
}

function HistoryItem({ g, voiceName }: { g: GenerationView; voiceName: string }) {
  const audio = g.assets.find((a) => a.type === "audio");
  const text = String(g.inputs.text ?? "");
  const pending = g.status !== "succeeded" && g.status !== "failed";
  const cost = g.costMicros != null ? formatUsd(g.costMicros) : g.status === "failed" ? "Not charged" : `About ${formatUsd(g.estCostMicros)}`;
  return (
    <li className="space-y-3 rounded-card border border-line bg-surface-2 p-4 shadow-card">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-ink-muted">
        <span className="font-medium text-ink">{voiceName || "Voice"}</span>
        <span>{g.modelName}</span>
        <span className="font-mono tabular-nums">{cost}</span>
        <time dateTime={g.createdAt} suppressHydrationWarning>{new Date(g.createdAt).toLocaleString()}</time>
        <span className="flex-1" />
        {audio && (
          <a
            href={audio.url.startsWith("/media/") ? `${audio.url}?download=1` : audio.url}
            download
            aria-label="Download"
            data-tip="Download"
            className={iconButtonClass({ variant: "ghost", size: "sm" })}
          >
            <Icon name="download" className="size-3.5" />
          </a>
        )}
        <IconLink href={`/library/${g.id}`} icon="library" label="Open in the library" variant="ghost" size="sm" />
      </div>
      <p className="line-clamp-3 whitespace-pre-wrap text-body text-ink-soft" title={text}>
        {text}
      </p>
      {audio ? (
        <audio src={audio.url} controls preload="none" className="h-9 w-full" />
      ) : pending ? (
        <div role="status" className="flex items-center gap-2 text-caption text-warning">
          <Spinner className="h-4 w-4" />
          {g.status === "queued" ? "Queued…" : g.status === "finalizing" ? "Saving…" : "Generating speech…"}
          {(g.status === "queued" || g.status === "running") && <CancelJobButton id={g.id} />}
        </div>
      ) : (
        <p className="text-caption text-danger">Failed{g.error ? `: ${g.error}` : ""}</p>
      )}
    </li>
  );
}
