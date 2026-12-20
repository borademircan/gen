"use client";

import { useSyncExternalStore } from "react";

// The compare list: images and videos picked with "Add to compare", kept in this browser
// (localStorage, so each device has its own) and shown on /compare. Up to 24.

export type CompareEntry = {
  assetId: string;
  url: string;
  type: "image" | "video";
  width: number;
  height: number;
  label: string;
  generationId: string | null;
};

const KEY = "gen-compare";
export const MAX_COMPARE = 24;
const EMPTY: CompareEntry[] = [];
let cache: CompareEntry[] | null = null;
const listeners = new Set<() => void>();

function read(): CompareEntry[] {
  if (cache) return cache;
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    cache = Array.isArray(v) ? (v as CompareEntry[]).filter((e) => e && typeof e.assetId === "string" && typeof e.url === "string") : [];
  } catch {
    cache = [];
  }
  return cache;
}

function write(next: CompareEntry[]) {
  cache = next.slice(0, MAX_COMPARE);
  localStorage.setItem(KEY, JSON.stringify(cache));
  for (const l of listeners) l();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  // Another tab changed it.
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) {
      cache = null;
      cb();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

export function useCompare(): CompareEntry[] {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}

export function addToCompare(entries: CompareEntry[]) {
  const now = read();
  write([...now, ...entries.filter((e) => !now.some((n) => n.assetId === e.assetId))]);
}

export function removeFromCompare(assetIds: string[]) {
  write(read().filter((e) => !assetIds.includes(e.assetId)));
}

export function clearCompare() {
  write([]);
}

type Media = { id: string; url: string; type: string; width: number | null; height: number | null };

/** The images and videos of a generation, as compare entries. */
export function compareEntries(assets: Media[], label: string, generationId: string | null): CompareEntry[] {
  const visual = assets.filter((a) => a.type === "image" || a.type === "video");
  const short = label.trim().replace(/\s+/g, " ").slice(0, 48) || "Untitled";
  return visual.map((a, n) => ({
    assetId: a.id,
    url: a.url,
    type: a.type as "image" | "video",
    width: a.width ?? 1,
    height: a.height ?? 1,
    label: visual.length > 1 ? `${short} (${n + 1})` : short,
    generationId,
  }));
}
