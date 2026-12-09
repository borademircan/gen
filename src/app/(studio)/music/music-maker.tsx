"use client";

import Link from "next/link";
import { useState } from "react";
import { Chip, EmptyState, Field, Icon, IconButton, iconButtonClass, Input, Notice, PageHeader, Pill, Select, SubTabs, Textarea } from "@/components/ui";
import type { GenerationView } from "@/lib/generations";
import { formatUsd, SUNO_EST_MICROS } from "@/lib/pricing";
import { postGeneration, useGenerationStreams } from "../use-generation-streams";

// Songs made by Suno V6 (through sunoapi.org), laid out like Suno's Create page: Simple mode
// (describe the song, Suno writes the words) or Custom (your lyrics, style and title).

const STYLE_IDEAS = ["pop", "lo-fi hip hop", "cinematic orchestral", "synthwave", "acoustic folk", "deep house", "jazz piano", "rock ballad"];

type Music = { brief?: string; description?: string; lyrics?: string; title?: string; instrumental?: boolean; seconds?: number };

function minutes(s: number | null | undefined) {
  if (!s) return "";
  return `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex items-center gap-2.5 text-body text-ink-soft hover:text-ink">
      <span className={`relative h-5 w-9 rounded-full transition-colors duration-(--dur-fast) ${on ? "bg-accent" : "bg-surface-4"}`}>
        <span className={`absolute top-0.5 size-4 rounded-full bg-ink shadow-card transition-[left] duration-(--dur-fast) ${on ? "left-[18px]" : "left-0.5"}`} />
      </span>
      {label}
    </button>
  );
}

export function MusicMaker({ initial, hasKey }: { initial: GenerationView[]; hasKey: boolean }) {
  const { items, add } = useGenerationStreams(initial);
  const [mode, setMode] = useState<"simple" | "custom">("simple");
  const [description, setDescription] = useState("");
  const [instrumental, setInstrumental] = useState(false);
  const [lyrics, setLyrics] = useState("");
  const [style, setStyle] = useState("");
  const [title, setTitle] = useState("");
  const [gender, setGender] = useState<"" | "m" | "f">("");
  const [lengthS, setLengthS] = useState(120);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ready = hasKey && (mode === "simple" ? description.trim().length >= 3 : style.trim().length >= 2 && (instrumental || lyrics.trim().length > 0));

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body =
      mode === "simple"
        ? { mode, description, instrumental }
        : { mode, style, lyrics: instrumental ? undefined : lyrics, title: title || undefined, instrumental, vocalGender: gender || null, lengthS };
    const res = await postGeneration("/api/music", body);
    setBusy(false);
    if (res.ok) add(res.generation);
    else setError(res.error);
  }

  function addStyle(s: string) {
    setStyle((cur) => (cur.toLowerCase().includes(s) ? cur : cur.trim() ? `${cur.trim()}, ${s}` : s));
  }

  return (
    <>
      <PageHeader icon="music"
        title="Music"
        description="Describe a song, or write your own lyrics and style, and Suno makes it."
        actions={<Pill tone="accent" icon="music">Suno V6</Pill>}
      />
      <div className="grid gap-(--space-section) lg:grid-cols-[380px_1fr]">
        <form onSubmit={create} className="glass-2 space-y-4 self-start rounded-card p-(--space-card)">
          <SubTabs
            label="Mode"
            className="w-full"
            items={[
              { value: "simple", label: "Simple" },
              { value: "custom", label: "Custom" },
            ]}
            value={mode}
            onChange={setMode}
          />

          {mode === "simple" ? (
            <Field label="Song description" hint={<span className="block text-right font-mono tabular-nums">{description.length}/500</span>}>
              <Textarea value={description} onChange={(e) => setDescription(e.target.value.slice(0, 500))} rows={5} placeholder="An upbeat summer pop song about a road trip with friends" />
            </Field>
          ) : (
            <>
              {!instrumental && (
                <Field label="Lyrics" hint={<span className="block text-right font-mono tabular-nums">{lyrics.length}/5000</span>}>
                  <Textarea value={lyrics} onChange={(e) => setLyrics(e.target.value.slice(0, 5000))} rows={8} placeholder={"[Verse]\nWrite your own lyrics here\n\n[Chorus]\n…"} className="font-mono" />
                </Field>
              )}
              <Field label="Style of music">
                <Textarea value={style} onChange={(e) => setStyle(e.target.value.slice(0, 1000))} rows={3} placeholder="dreamy synthwave, female vocals, 100 bpm" />
              </Field>
              <div className="flex flex-wrap gap-1.5">
                {STYLE_IDEAS.map((s) => (
                  <Chip key={s} icon="plus" onClick={() => addStyle(s)}>
                    {s}
                  </Chip>
                ))}
              </div>
              <Field label="Title">
                <Input value={title} onChange={(e) => setTitle(e.target.value.slice(0, 80))} placeholder="Optional" />
              </Field>
              <div className="flex flex-wrap items-center gap-3 text-body text-ink-muted">
                {!instrumental && (
                  <Select value={gender} onChange={(e) => setGender(e.target.value as "" | "m" | "f")} aria-label="Voice" className="w-40">
                    <option value="">Any voice</option>
                    <option value="f">Female voice</option>
                    <option value="m">Male voice</option>
                  </Select>
                )}
                <label className="flex items-center gap-2 text-caption font-medium">
                  Length
                  <span className="w-20">
                    <Input type="number" min={10} max={360} value={lengthS} onChange={(e) => setLengthS(Math.min(360, Math.max(10, Number(e.target.value) || 10)))} className="font-mono tabular-nums" />
                  </span>
                  s
                </label>
              </div>
            </>
          )}

          <Toggle on={instrumental} onChange={setInstrumental} label="Instrumental" />

          {!hasKey && (
            <Notice tone="warning">
              Suno needs a sunoapi.org API key.{" "}
              <Link href="/keys" className="text-ink underline">
                Add it on the Keys page
              </Link>
              .
            </Notice>
          )}
          {error && <Notice tone="danger">{error}</Notice>}
          <div className="flex items-center justify-between gap-3 border-t border-line pt-4">
            <p className="text-caption text-ink-faint">Each request makes two takes. The price is an estimate: you&apos;re charged what your sunoapi.org credits actually drop.</p>
            <span className="flex shrink-0 items-center gap-2">
              <span className="font-mono text-caption tabular-nums text-ink-muted">≈ {formatUsd(SUNO_EST_MICROS)}</span>
              <IconButton
                type="submit"
                icon="sparkles"
                label={busy ? "Starting…" : `Create (≈ ${formatUsd(SUNO_EST_MICROS)})`}
                variant="flare"
                size="lg"
                busy={busy}
                disabled={busy || !ready}
              />
            </span>
          </div>
        </form>

        <section aria-label="Your songs" className="space-y-3">
          {items.length === 0 ? (
            <EmptyState icon="music" title="Your songs show up here." />
          ) : (
            items.map((g) => {
              const m = (g.inputs.music ?? {}) as Music;
              const name = m.title || g.prompt;
              const style = m.description ? (m.instrumental ? "Instrumental" : "Suno wrote the lyrics") : `${m.brief ?? ""}${m.instrumental ? " · instrumental" : ""}`;
              return (
                <article key={g.id} className="rounded-card border border-line bg-surface-2 p-4 shadow-card">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <Link href={`/library/${g.id}`} className="line-clamp-1 text-body font-medium text-ink hover:underline">
                        {name}
                      </Link>
                      <p className="line-clamp-1 text-caption text-ink-muted">{style}</p>
                    </div>
                    <span className="shrink-0 font-mono text-caption tabular-nums text-ink-muted">{g.costMicros != null ? formatUsd(g.costMicros) : `≈ ${formatUsd(g.estCostMicros)}`}</span>
                  </div>
                  {g.status === "succeeded" ? (
                    <div className="mt-3 space-y-2">
                      {g.assets.map((a, i) => (
                        <div key={a.id} className="flex items-center gap-2">
                          <span className="w-12 shrink-0 text-caption text-ink-faint">Take {i + 1}</span>
                          <audio src={a.url} controls preload="none" className="h-8 min-w-0 flex-1" />
                          <span className="w-10 shrink-0 text-right font-mono text-caption tabular-nums text-ink-faint">{minutes(a.durationS)}</span>
                          <a href={a.url} download aria-label="Download" data-tip="Download" data-tip-pos="end" className={iconButtonClass({ variant: "ghost", size: "sm" })}>
                            <Icon name="download" className="size-3.5" />
                          </a>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className={`mt-3 text-body ${g.status === "failed" ? "text-danger" : "text-warning"}`}>{g.status === "failed" ? `Failed${g.error ? `: ${g.error}` : ""}` : "Making two takes… (usually 1–3 minutes)"}</p>
                  )}
                </article>
              );
            })
          )}
        </section>
      </div>
    </>
  );
}
