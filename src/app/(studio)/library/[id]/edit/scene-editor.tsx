"use client";

import { useRef, useState } from "react";
import type { Scene } from "@/lib/animation/source";
import type { GenerationView } from "@/lib/generations";
import { EmptyState, Field, IconButton, Section, Textarea } from "@/components/ui";
import { CollapseButton } from "../../../collapse-button";
import { GenerationCard } from "../../../generation-card";
import { postGeneration, useGenerationStreams } from "../../../use-generation-streams";

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** The video, its scenes to pick from, the change to ask for, and the versions made so far. */
export function SceneEditor({ id, videoUrl, scenes, versions }: { id: string; videoUrl: string; scenes: Scene[]; versions: GenerationView[] }) {
  const video = useRef<HTMLVideoElement>(null);
  const [selected, setSelected] = useState<number | null>(scenes.length ? 0 : null);
  const [playing, setPlaying] = useState<number | null>(null);
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(true);
  const { items, add } = useGenerationStreams(versions);

  function pick(i: number | null) {
    setSelected(i);
    if (i != null && video.current) {
      video.current.currentTime = scenes[i].start;
      void video.current.play().catch(() => {});
    }
  }

  async function apply() {
    setError(null);
    setBusy(true);
    const res = await postGeneration(`/api/generations/${id}/edit`, { scene: selected, instruction });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    add(res.generation);
    setInstruction("");
  }

  const target = selected != null ? scenes[selected] : null;

  return (
    <div className={`grid items-start gap-6 ${open ? "md:grid-cols-[minmax(0,1fr)_20rem]" : "md:grid-cols-[minmax(0,1fr)_2.5rem]"}`}>
      <div className="min-w-0 space-y-6">
        <video
          ref={video}
          src={videoUrl}
          controls
          className="max-h-[70vh] w-full rounded-card border border-line bg-black shadow-card"
          onTimeUpdate={(e) => {
            const t = e.currentTarget.currentTime;
            const i = scenes.findIndex((s) => t >= s.start && t < s.end);
            setPlaying(i < 0 ? null : i);
          }}
        />

        <Section title="Versions made from this video">
          {items.length === 0 ? (
            <EmptyState icon="video" title="None yet." className="py-8" />
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((g) => (
                <GenerationCard key={g.id} g={g} />
              ))}
            </ul>
          )}
        </Section>
      </div>

      <aside aria-label="Scenes" className="glass-2 rounded-card md:sticky md:top-6 md:max-h-[calc(100vh-3rem)] md:overflow-y-auto">
        <div className={`flex items-center gap-2 p-2 ${open ? "justify-between border-b border-line" : "justify-center"}`}>
          {open && <p className="px-2 text-lead font-medium text-ink">Scenes</p>}
          <CollapseButton open={open} side="right" label="scenes panel" onClick={() => setOpen((o) => !o)} />
        </div>
        {open && (
          <div className="space-y-4 p-3">
            <div className="flex flex-col gap-1.5">
              {scenes.map((s, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => pick(i)}
                  className={`rounded-control border px-3 py-2 text-left text-body transition-colors duration-(--dur-fast) ${
                    selected === i ? "border-transparent bg-ink text-canvas shadow-card" : "border-line text-ink-soft hover:bg-white/[0.06] hover:text-ink"
                  } ${playing === i && selected !== i ? "ring-1 ring-accent/70" : ""}`}
                >
                  <span className="block font-medium">
                    {i + 1}. {s.title}
                  </span>
                  <span className={`font-mono text-micro tabular-nums ${selected === i ? "text-canvas/60" : "text-ink-faint"}`}>
                    {fmt(s.start)}–{fmt(s.end)}
                  </span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => pick(null)}
                className={`rounded-control border px-3 py-2 text-left text-body transition-colors duration-(--dur-fast) ${selected === null ? "border-transparent bg-ink text-canvas shadow-card" : "border-line text-ink-soft hover:bg-white/[0.06] hover:text-ink"}`}
              >
                Whole video
              </button>
            </div>

            <div className="space-y-3 border-t border-line pt-4">
              <Field label={target ? `What should change in “${target.title}”?` : "What should change in the video?"}>
                <Textarea
                  value={instruction}
                  onChange={(e) => setInstruction(e.target.value)}
                  rows={5}
                  maxLength={2000}
                  placeholder="Make the headline bigger and gold, and slow the logo reveal down."
                />
              </Field>
              <div className="flex justify-end">
                <IconButton
                  icon="sparkles"
                  label={busy ? "Starting…" : "Make this change"}
                  variant="flare"
                  size="lg"
                  tip="end"
                  onClick={apply}
                  disabled={busy || !instruction.trim()}
                  busy={busy}
                />
              </div>
              <p className="text-caption text-ink-faint">Claude changes the page and the video is recorded again with the same voice and music. The voice and music are kept, so they aren’t paid for again. It takes a few minutes.</p>
              {error && (
                <p role="alert" className="text-caption text-danger">
                  {error}
                </p>
              )}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
