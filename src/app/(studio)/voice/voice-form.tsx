"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { GenerationView } from "@/lib/generations";
import { formatUsd, MICROS } from "@/lib/pricing";
import { CancelJobButton } from "../cancel-job-button";
import { Spinner } from "../generation-card";
import { Icon, IconButton, tipAt } from "../studio/studio-icons";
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

const field = "w-full rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white outline-none focus:border-white/40";
const linkButton = `${tipAt("top")} inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-white/15 text-white/80 hover:bg-white/10 hover:text-white`;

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
    <label className="block space-y-1">
      <span className="flex justify-between text-xs text-white/70">
        {label}
        <span className="tabular-nums text-white/50">{shown}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-white" />
      <span className="flex justify-between text-[11px] text-white/40">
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
      <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
        No voice model is available. Add an ElevenLabs or fal key on the Keys page (or ENABLE_MOCK_PROVIDER=1 for development).
      </p>
    );
  }

  return (
    <form onSubmit={generate} className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-6">
        <div className="overflow-hidden rounded-xl border border-white/10 bg-white/5">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={14}
            placeholder="Type or paste what the voice should say…"
            aria-label="Script"
            className="block w-full resize-y bg-transparent px-4 py-3 text-[15px] leading-relaxed outline-none placeholder:text-white/30"
          />
          <div className="flex flex-wrap items-center gap-3 border-t border-white/10 px-4 py-2.5 text-xs text-white/50">
            <span className={`tabular-nums ${tooLong ? "text-red-400" : ""}`}>
              {chars.toLocaleString()} / {max.toLocaleString()} characters
            </span>
            {model && (
              <span title={`${model.name}: ${formatUsd(Math.round(model.usdPerKchar * MICROS))} per 1,000 characters`}>
                {chars > 0 ? `About ${formatUsd(estimate)}` : `${formatUsd(Math.round(model.usdPerKchar * MICROS))} per 1,000 characters`}
              </span>
            )}
            <span className="flex-1" />
            {text && <IconButton icon="x" label="Clear the text" variant="ghost" onClick={() => setText("")} />}
            <button
              type="submit"
              disabled={busy || !text.trim() || !voice || tooLong}
              className="inline-flex items-center gap-2 rounded-md bg-white px-4 py-1.5 text-sm font-medium text-black hover:bg-white/85 disabled:opacity-40"
            >
              {busy && <Spinner className="h-4 w-4" />}
              Generate speech
            </button>
          </div>
        </div>
        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}

        <section aria-labelledby="voice-history" className="space-y-2">
          <h2 id="voice-history" className="text-sm font-medium text-white/70">
            History
          </h2>
          {items.length === 0 ? (
            <p className="text-sm text-white/40">Nothing yet. Speech you make shows up here.</p>
          ) : (
            <ul className="space-y-2">
              {items.map((g) => (
                <HistoryItem key={g.id} g={g} voiceName={voiceNames.get(`${g.modelId}:${String(g.inputs.voice ?? "")}`) ?? String(g.inputs.voice ?? "")} />
              ))}
            </ul>
          )}
        </section>
      </div>

      <aside className="h-fit space-y-5 rounded-xl border border-white/10 bg-white/5 p-4 lg:sticky lg:top-4">
        <label className="block space-y-1">
          <span className="text-xs text-white/70">Model</span>
          <select value={modelId} onChange={(e) => pickModel(e.target.value)} className={field}>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          {model?.description && <span className="block text-[11px] text-white/40">{model.description}</span>}
        </label>

        <div className="space-y-1.5">
          <span className="text-xs text-white/70">Voice</span>
          {voices.length === 0 ? (
            <>
              <input value={voice} onChange={(e) => setVoice(e.target.value.trim())} placeholder="Voice ID" aria-label="Voice ID" className={field} />
              <span className="block text-[11px] text-white/40">Couldn&apos;t load this account&apos;s voices. Paste a voice ID from ElevenLabs.</span>
            </>
          ) : (
            <>
              <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`Search ${voices.length} voices`} aria-label="Search voices" className={field} />
              <ul role="listbox" aria-label="Voices" className="max-h-72 overflow-y-auto rounded-lg border border-white/10">
                {shownVoices.length === 0 && <li className="px-3 py-2 text-xs text-white/40">No voice matches.</li>}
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
                    className={`flex cursor-pointer items-center gap-2 px-2 py-1 text-sm outline-none focus-visible:bg-white/10 ${v.id === voice ? "bg-white/15 text-white" : "text-white/70 hover:bg-white/5"}`}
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
          <div className="space-y-4 border-t border-white/10 pt-4">
            <div className="flex items-center justify-between">
              <span className="text-xs text-white/70">Voice settings</span>
              <IconButton
                icon="refresh"
                label="Reset to defaults"
                tip="end"
                variant="ghost"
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

const DOWNLOAD = "M12 4v12 M7 11l5 5 5-5 M4 20h16";

function HistoryItem({ g, voiceName }: { g: GenerationView; voiceName: string }) {
  const audio = g.assets.find((a) => a.type === "audio");
  const text = String(g.inputs.text ?? "");
  const pending = g.status !== "succeeded" && g.status !== "failed";
  const cost = g.costMicros != null ? formatUsd(g.costMicros) : g.status === "failed" ? "Not charged" : `About ${formatUsd(g.estCostMicros)}`;
  return (
    <li className="space-y-2 rounded-xl border border-white/10 bg-white/5 p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-white/50">
        <span className="font-medium text-white/80">{voiceName || "Voice"}</span>
        <span>{g.modelName}</span>
        <span>{cost}</span>
        <time dateTime={g.createdAt} suppressHydrationWarning>{new Date(g.createdAt).toLocaleString()}</time>
        <span className="flex-1" />
        {audio && (
          <a href={audio.url.startsWith("/media/") ? `${audio.url}?download=1` : audio.url} download aria-label="Download" data-tip="Download" className={linkButton}>
            <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
              <path d={DOWNLOAD} />
            </svg>
          </a>
        )}
        <Link href={`/library/${g.id}`} aria-label="Open in the library" data-tip="Open in the library" className={linkButton}>
          <Icon name="grid" />
        </Link>
      </div>
      <p className="line-clamp-3 whitespace-pre-wrap text-sm text-white/85" title={text}>
        {text}
      </p>
      {audio ? (
        <audio src={audio.url} controls preload="none" className="h-9 w-full" />
      ) : pending ? (
        <div role="status" className="flex items-center gap-2 text-xs text-amber-300">
          <Spinner className="h-4 w-4" />
          {g.status === "queued" ? "Queued…" : g.status === "finalizing" ? "Saving…" : "Generating speech…"}
          {(g.status === "queued" || g.status === "running") && <CancelJobButton id={g.id} />}
        </div>
      ) : (
        <p className="text-xs text-red-400">Failed{g.error ? `: ${g.error}` : ""}</p>
      )}
    </li>
  );
}
