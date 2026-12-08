"use client";

import Link from "next/link";
import { useState } from "react";
import type { GenerationView } from "@/lib/generations";
import { formatUsd, SUNO_EST_MICROS } from "@/lib/pricing";
import { postGeneration, useGenerationStreams } from "../use-generation-streams";

// Songs made by Suno V6 (through sunoapi.org), laid out like Suno's Create page: Simple mode
// (describe the song, Suno writes the words) or Custom (your lyrics, style and title).

const field = "w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white outline-none focus:border-white/40";
const STYLE_IDEAS = ["pop", "lo-fi hip hop", "cinematic orchestral", "synthwave", "acoustic folk", "deep house", "jazz piano", "rock ballad"];

type Music = { brief?: string; description?: string; lyrics?: string; title?: string; instrumental?: boolean; seconds?: number };

function minutes(s: number | null | undefined) {
  if (!s) return "";
  return `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex items-center gap-2 text-sm text-white/80">
      <span className={`relative h-5 w-9 rounded-full transition ${on ? "bg-white" : "bg-white/20"}`}>
        <span className={`absolute top-0.5 size-4 rounded-full transition ${on ? "left-[18px] bg-black" : "left-0.5 bg-white"}`} />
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
    <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
      <form onSubmit={create} className="space-y-4 self-start rounded-xl border border-white/10 bg-white/[0.03] p-4">
        <div className="flex items-center justify-between">
          <h1 className="text-lg font-semibold">Music</h1>
          <span className="rounded-md border border-white/15 px-2 py-0.5 text-xs text-white/60">Suno V6</span>
        </div>
        <div role="tablist" className="flex gap-1 rounded-lg bg-black/30 p-1 text-sm">
          {(["simple", "custom"] as const).map((m) => (
            <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)} className={`flex-1 rounded-md px-3 py-1.5 ${mode === m ? "bg-white text-black" : "text-white/60 hover:text-white"}`}>
              {m === "simple" ? "Simple" : "Custom"}
            </button>
          ))}
        </div>

        {mode === "simple" ? (
          <label className="block space-y-1.5">
            <span className="text-sm text-white/70">Song description</span>
            <textarea value={description} onChange={(e) => setDescription(e.target.value.slice(0, 500))} rows={5} placeholder="An upbeat summer pop song about a road trip with friends" className={field} />
            <span className="block text-right text-xs text-white/40">{description.length}/500</span>
          </label>
        ) : (
          <>
            {!instrumental && (
              <label className="block space-y-1.5">
                <span className="text-sm text-white/70">Lyrics</span>
                <textarea value={lyrics} onChange={(e) => setLyrics(e.target.value.slice(0, 5000))} rows={8} placeholder={"[Verse]\nWrite your own lyrics here\n\n[Chorus]\n…"} className={`${field} font-mono`} />
                <span className="block text-right text-xs text-white/40">{lyrics.length}/5000</span>
              </label>
            )}
            <label className="block space-y-1.5">
              <span className="text-sm text-white/70">Style of music</span>
              <textarea value={style} onChange={(e) => setStyle(e.target.value.slice(0, 1000))} rows={3} placeholder="dreamy synthwave, female vocals, 100 bpm" className={field} />
            </label>
            <div className="flex flex-wrap gap-1">
              {STYLE_IDEAS.map((s) => (
                <button key={s} type="button" onClick={() => addStyle(s)} className="rounded-full border border-white/15 px-2.5 py-0.5 text-xs text-white/70 hover:bg-white/10">
                  + {s}
                </button>
              ))}
            </div>
            <label className="block space-y-1.5">
              <span className="text-sm text-white/70">Title</span>
              <input value={title} onChange={(e) => setTitle(e.target.value.slice(0, 80))} placeholder="Optional" className={field} />
            </label>
            <div className="flex flex-wrap items-center gap-3 text-sm text-white/70">
              {!instrumental && (
                <select value={gender} onChange={(e) => setGender(e.target.value as "" | "m" | "f")} aria-label="Voice" className="rounded-lg border border-white/15 bg-black/30 px-2 py-1.5">
                  <option value="">Any voice</option>
                  <option value="f">Female voice</option>
                  <option value="m">Male voice</option>
                </select>
              )}
              <label className="flex items-center gap-1.5">
                Length
                <input type="number" min={10} max={360} value={lengthS} onChange={(e) => setLengthS(Math.min(360, Math.max(10, Number(e.target.value) || 10)))} className="w-20 rounded-lg border border-white/15 bg-black/30 px-2 py-1.5" />s
              </label>
            </div>
          </>
        )}

        <Toggle on={instrumental} onChange={setInstrumental} label="Instrumental" />

        {!hasKey && (
          <p className="text-sm text-amber-200">
            Suno needs a sunoapi.org API key.{" "}
            <Link href="/keys" className="underline">
              Add it on the Keys page
            </Link>
            .
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}
        <button disabled={busy || !ready} className="w-full rounded-lg bg-white px-4 py-2 font-medium text-black disabled:opacity-40">
          {busy ? "Starting…" : `Create (≈ ${formatUsd(SUNO_EST_MICROS)})`}
        </button>
        <p className="text-xs text-white/40">Each request makes two takes. The price is an estimate: you&apos;re charged what your sunoapi.org credits actually drop.</p>
      </form>

      <section aria-label="Your songs" className="space-y-2">
        {items.length === 0 ? (
          <p className="rounded-xl border border-dashed border-white/15 p-8 text-center text-sm text-white/50">Your songs show up here.</p>
        ) : (
          items.map((g) => {
            const m = (g.inputs.music ?? {}) as Music;
            const name = m.title || g.prompt;
            const style = m.description ? (m.instrumental ? "Instrumental" : "Suno wrote the lyrics") : `${m.brief ?? ""}${m.instrumental ? " · instrumental" : ""}`;
            return (
              <article key={g.id} className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <Link href={`/library/${g.id}`} className="line-clamp-1 font-medium hover:underline">
                      {name}
                    </Link>
                    <p className="line-clamp-1 text-xs text-white/50">{style}</p>
                  </div>
                  <span className="shrink-0 text-xs text-white/40">{g.costMicros != null ? formatUsd(g.costMicros) : `≈ ${formatUsd(g.estCostMicros)}`}</span>
                </div>
                {g.status === "succeeded" ? (
                  <div className="mt-2 space-y-1.5">
                    {g.assets.map((a, i) => (
                      <div key={a.id} className="flex items-center gap-2">
                        <span className="w-12 shrink-0 text-xs text-white/40">Take {i + 1}</span>
                        <audio src={a.url} controls preload="none" className="h-8 min-w-0 flex-1" />
                        <span className="w-10 shrink-0 text-right text-xs text-white/40">{minutes(a.durationS)}</span>
                        <a href={a.url} download className="shrink-0 text-xs text-white/60 underline hover:text-white">
                          Download
                        </a>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className={`mt-2 text-sm ${g.status === "failed" ? "text-red-400" : "text-amber-300"}`}>{g.status === "failed" ? `Failed${g.error ? `: ${g.error}` : ""}` : "Making two takes… (usually 1–3 minutes)"}</p>
                )}
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}
