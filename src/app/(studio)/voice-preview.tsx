"use client";

import { useRef, useState } from "react";
import type { GenerationView } from "@/lib/generations";
import { IconButton } from "@/components/ui";

/** Plays a short sample of a voice. The sample is made once per voice and reused. */
export function VoicePreview({ voiceModelId, voice, compact = false }: { voiceModelId: string; voice: string; /** An icon button (lists of voices). */ compact?: boolean }) {
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);

  function play(url: string) {
    audio.current?.pause();
    audio.current = new Audio(url);
    void audio.current.play();
    setState("idle");
  }

  async function preview() {
    if (!voiceModelId || !voice) return;
    setState("loading");
    setError(null);
    const res = await fetch("/api/voices/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voiceModelId, voice }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setState("error");
      setError(data.error ?? "Couldn't make a preview");
      return;
    }
    const g = data.generation as GenerationView;
    if (g.assets[0]) return play(g.assets[0].url);
    // Not made yet: wait for it on the status stream.
    const es = new EventSource(`/api/generations/${g.id}/events`);
    es.addEventListener("update", (ev) => {
      const v = JSON.parse((ev as MessageEvent).data) as GenerationView;
      if (v.status === "succeeded" && v.assets[0]) {
        es.close();
        play(v.assets[0].url);
      } else if (v.status === "failed") {
        es.close();
        setState("error");
        setError(v.error ?? "The preview failed");
      }
    });
    es.addEventListener("error", () => es.close());
  }

  if (compact) {
    return (
      <IconButton
        icon={state === "error" ? "refresh" : "play"}
        label={state === "loading" ? "Loading sample…" : state === "error" ? (error ?? "The preview failed") : "Play a sample"}
        tip="end"
        variant="ghost"
        size="sm"
        onClick={(e) => {
          e.stopPropagation();
          void preview();
        }}
        busy={state === "loading"}
        disabled={state === "loading" || !voice}
        className={state === "error" ? "text-danger" : undefined}
      />
    );
  }

  return (
    <span className="inline-flex items-center gap-2">
      <IconButton
        icon="play"
        label={state === "loading" ? "Loading…" : "Preview"}
        variant="glass"
        size="sm"
        onClick={preview}
        busy={state === "loading"}
        disabled={state === "loading" || !voice}
      />
      {error && <span className="text-caption text-danger">{error}</span>}
    </span>
  );
}
