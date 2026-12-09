"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { GenerationView } from "@/lib/generations";
import { Icon, IconButton, Spinner, iconButtonClass } from "@/components/ui";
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
  const moveLabel = busy ? "Moving…" : privateView ? "Move back to Library" : "Move to private";
  return (
    <div className="space-y-4">
      {items.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {selecting ? (
            <div className="glass-2 flex flex-wrap items-center gap-1.5 rounded-full py-1 pr-1 pl-4">
              <span className="mr-1 text-caption text-ink-soft">{n ? <span className="font-mono tabular-nums">{n} selected</span> : "Click items to select them"}</span>
              <button
                type="button"
                onClick={move}
                disabled={!n || busy}
                aria-label={moveLabel}
                data-tip={moveLabel}
                aria-busy={busy || undefined}
                className={iconButtonClass({ variant: "primary", size: "sm" })}
              >
                {busy ? <Spinner className="size-3.5" /> : privateView ? <Icon name="library" className="size-3.5" /> : <Icon name="lock" className="size-3.5 shrink-0" />}
              </button>
              <IconButton
                icon={n === items.length ? "minus" : "grid"}
                label={n === items.length ? "Select none" : "Select all"}
                size="sm"
                variant="ghost"
                onClick={() => setPicked(n === items.length ? new Set() : new Set(items.map((g) => g.id)))}
              />
              <IconButton icon="x" label="Cancel" size="sm" variant="ghost" onClick={stop} />
            </div>
          ) : (
            <IconButton icon="check" label="Select" size="sm" onClick={() => setSelecting(true)} />
          )}
          {error && (
            <span role="alert" className="text-caption text-danger">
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
                  className={`absolute inset-0 z-10 rounded-card transition-colors duration-(--dur-fast) ${picked.has(g.id) ? "bg-accent-soft ring-2 ring-accent ring-inset" : "hover:bg-white/[0.05]"}`}
                >
                  <span
                    className={`absolute top-3 left-3 flex size-6 items-center justify-center rounded-chip border transition-colors ${picked.has(g.id) ? "border-accent bg-accent text-white shadow-glow" : "glass-2 border-line-strong"}`}
                  >
                    {picked.has(g.id) && <Icon name="check" className="size-3.5" strokeWidth={2.4} />}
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

