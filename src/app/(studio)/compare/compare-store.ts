"use client";

import { useSyncExternalStore } from "react";
import type { CompareEntry } from "@/lib/compare";

export type { CompareEntry };

// The compare list in the browser: a copy of the person's list on the server (/api/compare), so the
// Add to compare buttons, the sidebar count and /compare stay in step. It's fetched again when the
// window comes back into focus and when the assistant changes something ("gen:changed").

export const MAX_COMPARE = 24;
const EMPTY: CompareEntry[] = [];
const OLD_KEY = "gen-compare";
let cache: CompareEntry[] = EMPTY;
let loaded = false;
let started = false;
const listeners = new Set<() => void>();

function set(next: CompareEntry[]) {
  cache = next;
  loaded = true;
  for (const l of listeners) l();
}

async function send(method: "GET" | "POST" | "DELETE", body?: unknown) {
  try {
    const res = await fetch("/api/compare", { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
    const data = (await res.json().catch(() => null)) as { items?: CompareEntry[]; error?: string } | null;
    if (data?.items) set(data.items);
    else if (method !== "GET") {
      await send("GET");
      if (data?.error) window.alert(data.error);
    }
  } catch {
    // Offline: keep what's shown.
  }
}

export function refreshCompare() {
  return send("GET");
}

/** Lists kept in this browser before the list moved to the server go up once. */
async function moveOldList() {
  let old: CompareEntry[] = [];
  try {
    old = JSON.parse(localStorage.getItem(OLD_KEY) ?? "[]");
  } catch {}
  localStorage.removeItem(OLD_KEY);
  if (Array.isArray(old) && old.length) {
    const ok = old.filter((e) => e && typeof e.assetId === "string");
    await send("POST", { assetIds: ok.map((e) => e.assetId), labels: Object.fromEntries(ok.map((e) => [e.assetId, String(e.label ?? "").slice(0, 80)])) });
  }
}

function start() {
  if (started) return;
  started = true;
  void moveOldList().then(refreshCompare);
  window.addEventListener("focus", () => void refreshCompare());
  window.addEventListener("gen:changed", () => void refreshCompare());
}

function subscribe(cb: () => void) {
  start();
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useCompare(): CompareEntry[] {
  return useSyncExternalStore(subscribe, () => cache, () => EMPTY);
}

/** False until the list has come from the server once. */
export function useCompareLoaded(): boolean {
  return useSyncExternalStore(subscribe, () => loaded, () => false);
}

export function addToCompare(entries: CompareEntry[]) {
  const fresh = entries.filter((e) => !cache.some((c) => c.assetId === e.assetId));
  if (fresh.length === 0) return;
  set([...cache, ...fresh]);
  void send("POST", { assetIds: fresh.map((e) => e.assetId), labels: Object.fromEntries(fresh.map((e) => [e.assetId, e.label])) });
}

export function removeFromCompare(assetIds: string[]) {
  set(cache.filter((e) => !assetIds.includes(e.assetId)));
  void send("DELETE", { assetIds });
}

export function clearCompare() {
  set([]);
  void send("DELETE", { all: true });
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
