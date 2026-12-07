"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { GenerationView } from "@/lib/generations";
import { GenerationCard } from "../generation-card";

/**
 * The Library's cards, with a Select mode: pick items and move them to your private library
 * (or, in the Private view, back to the shared Library).
 */
export function LibraryGrid({ items, privateView }: { items: GenerationView[]; privateView: boolean }) {
  const router = useRouter();
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  function stop() {
    setSelecting(false);
    setPicked(new Set());
    setError(null);
  }

  async function move() {
    setError(null);
    setBusy(true);
    const res = await fetch("/api/generations/private", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids: [...picked], private: !privateView }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) return setError((await res?.json().catch(() => null))?.error ?? "Couldn't move them. Try again.");
    stop();
    router.refresh();
  }

  const n = picked.size;
  return (
    <div className="space-y-3">
      {items.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {selecting ? (
            <>
              <span className="text-white/60">{n ? `${n} selected` : "Click items to select them"}</span>
              <button
                type="button"
                onClick={move}
                disabled={!n || busy}
                className="rounded-lg bg-white px-3 py-1 font-medium text-black disabled:opacity-40"
              >
                {busy ? "Moving…" : privateView ? "Move back to Library" : "Move to private"}
              </button>
              <button type="button" onClick={() => setPicked(n === items.length ? new Set() : new Set(items.map((g) => g.id)))} className="rounded-lg border border-white/15 px-3 py-1 hover:bg-white/10">
                {n === items.length ? "Select none" : "Select all"}
              </button>
              <button type="button" onClick={stop} className="px-2 py-1 text-white/60 hover:text-white">
                Cancel
              </button>
            </>
          ) : (
            <button type="button" onClick={() => setSelecting(true)} className="rounded-lg border border-white/15 px-3 py-1 hover:bg-white/10">
              Select
            </button>
          )}
          {error && (
            <span role="alert" className="text-xs text-red-400">
              {error}
            </span>
          )}
        </div>
      )}
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((g) => (
          <GenerationCard
            key={g.id}
            g={g}
            overlay={
              selecting ? (
                <button
                  type="button"
                  aria-pressed={picked.has(g.id)}
                  aria-label={picked.has(g.id) ? "Unselect" : "Select"}
                  onClick={() => toggle(g.id)}
                  className={`absolute inset-0 z-10 rounded-xl ${picked.has(g.id) ? "bg-sky-400/15 ring-2 ring-sky-400 ring-inset" : "hover:bg-white/5"}`}
                >
                  <span
                    className={`absolute top-2 left-2 flex size-6 items-center justify-center rounded-md border text-sm ${picked.has(g.id) ? "border-sky-400 bg-sky-400 text-black" : "border-white/60 bg-black/50"}`}
                  >
                    {picked.has(g.id) ? "✓" : ""}
                  </span>
                </button>
              ) : undefined
            }
          />
        ))}
      </ul>
    </div>
  );
}
