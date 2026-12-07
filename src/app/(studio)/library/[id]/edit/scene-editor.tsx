"use client";

import { useRef, useState } from "react";
import type { Scene } from "@/lib/animation/source";
import type { GenerationView } from "@/lib/generations";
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
    <div className="space-y-6">
      <video
        ref={video}
        src={videoUrl}
        controls
        className="max-h-[60vh] w-full rounded-xl bg-black"
        onTimeUpdate={(e) => {
          const t = e.currentTarget.currentTime;
          const i = scenes.findIndex((s) => t >= s.start && t < s.end);
          setPlaying(i < 0 ? null : i);
        }}
      />

      <div className="space-y-2">
        <p className="text-sm text-white/60">Pick the scene to change</p>
        <div className="flex flex-wrap gap-2">
          {scenes.map((s, i) => (
            <button
              key={i}
              type="button"
              onClick={() => pick(i)}
              className={`rounded-lg border px-3 py-2 text-left text-sm ${
                selected === i ? "border-white bg-white text-black" : "border-white/15 text-white/80 hover:bg-white/10"
              } ${playing === i && selected !== i ? "ring-1 ring-amber-300/60" : ""}`}
            >
              <span className="block font-medium">
                {i + 1}. {s.title}
              </span>
              <span className={`text-xs ${selected === i ? "text-black/60" : "text-white/40"}`}>
                {fmt(s.start)}–{fmt(s.end)}
              </span>
            </button>
          ))}
          <button
            type="button"
            onClick={() => pick(null)}
            className={`rounded-lg border px-3 py-2 text-sm ${selected === null ? "border-white bg-white text-black" : "border-white/15 text-white/80 hover:bg-white/10"}`}
          >
            Whole video
          </button>
        </div>
      </div>

      <div className="space-y-2">
        <label className="flex flex-col gap-1 text-sm text-white/60">
          {target ? `What should change in “${target.title}”?` : "What should change in the video?"}
          <textarea
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            rows={3}
            maxLength={2000}
            placeholder="Make the headline bigger and gold, and slow the logo reveal down."
            className="w-full resize-y rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white outline-none focus:border-white/40"
          />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={apply}
            disabled={busy || !instruction.trim()}
            className="rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-black disabled:opacity-50"
          >
            {busy ? "Starting…" : "Make this change"}
          </button>
          <p className="text-xs text-white/40">Claude changes the page and the video is recorded again with the same voice and music. The voice and music are kept, so they aren’t paid for again. It takes a few minutes.</p>
        </div>
        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <p className="text-sm text-white/60">Versions made from this video</p>
        {items.length === 0 ? (
          <p className="text-sm text-white/40">None yet.</p>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((g) => (
              <GenerationCard key={g.id} g={g} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
