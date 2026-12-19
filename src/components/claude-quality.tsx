"use client";

import { useEffect, useState } from "react";
import type { ClaudeQuality } from "@/lib/claude-quality-shared";

// Gen's one Fast / Best setting, shared by every switch on screen: a change in one updates the others.

const EVENT = "gen:claude-quality";
let current: ClaudeQuality | null = null;
let loading: Promise<ClaudeQuality> | null = null;

function load(): Promise<ClaudeQuality> {
  loading ??= fetch("/api/claude-quality")
    .then((r) => (r.ok ? r.json() : { quality: "fast" }))
    .then((d: { quality?: ClaudeQuality }) => (current = d.quality === "best" ? "best" : "fast"))
    .catch(() => (current = "fast"));
  return loading;
}

export function useClaudeQuality(): [ClaudeQuality, (q: ClaudeQuality) => void] {
  const [quality, setLocal] = useState<ClaudeQuality>(current ?? "fast");
  useEffect(() => {
    let live = true;
    void load().then((q) => live && setLocal(q));
    const on = (e: Event) => setLocal((e as CustomEvent<ClaudeQuality>).detail);
    window.addEventListener(EVENT, on);
    return () => {
      live = false;
      window.removeEventListener(EVENT, on);
    };
  }, []);
  const set = (q: ClaudeQuality) => {
    const before = current ?? "fast";
    current = q;
    window.dispatchEvent(new CustomEvent(EVENT, { detail: q }));
    void fetch("/api/claude-quality", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ quality: q }) }).then((r) => {
      if (r.ok) return;
      current = before; // not saved: show what is really in effect
      window.dispatchEvent(new CustomEvent(EVENT, { detail: before }));
    });
  };
  return [quality, set];
}

export const QUALITY_TIP: Record<ClaudeQuality, string> = {
  fast: "Fast: Claude writes straight away. Click for Best: Claude thinks longer first, so complex work comes out better but takes longer. Applies to everything Claude writes in Gen.",
  best: "Best: Claude thinks longer first, so complex work comes out better but takes longer. Click for Fast. Applies to everything Claude writes in Gen.",
};
