"use client";

import { useEffect, useRef, useState } from "react";
import type { IconName } from "@/components/ui";

/** Outside the hook, so the React compiler sees no clock read during render. */
const now = () => Date.now();

/**
 * Dictation (Parakeet, on this server) for a chat box: records, transcribes, and hands the words
 * over with the target they were recorded for. Esc cancels a recording.
 */
export function useDictation({
  onWords,
  onError,
  onNote,
}: {
  onWords: (words: string, target: string) => void;
  onError: (message: string | null) => void;
  onNote: (text: string, icon: IconName) => void;
}) {
  const [rec, setRec] = useState<{ started: number; mr: MediaRecorder; target: string } | null>(null);
  const [secs, setSecs] = useState(0);
  const [transcribing, setTranscribing] = useState(false);
  const chunks = useRef<Blob[]>([]);

  useEffect(() => {
    if (!rec) return;
    const t = setInterval(() => setSecs(Math.floor((now() - rec.started) / 1000)), 250);
    return () => clearInterval(t);
  }, [rec]);

  async function start(target: string) {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return onError("This browser can't record audio");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      chunks.current = [];
      mr.ondataavailable = (e) => {
        if (e.data.size) chunks.current.push(e.data);
      };
      mr.start();
      setSecs(0);
      onError(null);
      setRec({ started: now(), mr, target });
    } catch {
      onError("Allow the microphone to dictate");
    }
  }

  /** Stops recording and resolves with the words (already handed to onWords), "" if there are none, or null if it failed. */
  function stop(): Promise<string | null> {
    const r = rec;
    if (!r) return Promise.resolve("");
    setRec(null);
    return new Promise((resolve) => {
      r.mr.onstop = async () => {
        r.mr.stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks.current, { type: r.mr.mimeType || "audio/webm" });
        let words: string | null = null;
        setTranscribing(true);
        try {
          const res = await fetch("/api/stt", { method: "POST", body: blob, headers: { "Content-Type": blob.type } });
          const d = (await res.json().catch(() => ({}))) as { text?: string; seconds?: number; error?: string };
          if (!res.ok || typeof d.text !== "string") throw new Error(d.error ?? "Dictation failed");
          words = d.text.trim();
          if (words) onWords(words, r.target);
          onNote(`Dictated ${Math.max(1, Math.round(d.seconds ?? (now() - r.started) / 1000))} s · free · on this server`, "mic");
        } catch (e) {
          words = null;
          onError(e instanceof Error ? e.message : "Dictation failed");
        }
        setTranscribing(false);
        resolve(words);
      };
      r.mr.stop();
    });
  }

  // Esc cancels a recording.
  useEffect(() => {
    if (!rec) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setRec(null);
      rec.mr.onstop = () => rec.mr.stream.getTracks().forEach((t) => t.stop());
      rec.mr.stop();
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [rec]);

  return { recording: Boolean(rec), target: rec?.target ?? null, time: `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`, transcribing, start, stop };
}
