"use client";

import { useEffect, useState } from "react";

// The preview plays each scene from a fresh <video>, so streaming every clip from the server as it
// comes up meant waiting (and fetching again) at each scene. Instead each clip and sound the
// project uses is downloaded once, whole, kept in the browser's cache storage (so it's still there
// after a reload) and played from memory.

const CACHE = "gen-studio-clips";
/** Files kept in the browser's cache storage; the oldest go first. */
const KEEP = 80;

const ready = new Map<string, string>(); // file URL → blob: URL
const loading = new Map<string, Promise<string | null>>();
const listeners = new Set<() => void>();

async function fromCache(url: string): Promise<Blob | null> {
  if (typeof caches === "undefined") return null;
  const hit = await caches
    .open(CACHE)
    .then((c) => c.match(url))
    .catch(() => undefined);
  return hit ? hit.blob() : null;
}

async function toCache(url: string, blob: Blob) {
  if (typeof caches === "undefined") return;
  try {
    const c = await caches.open(CACHE);
    await c.put(url, new Response(blob, { headers: { "content-type": blob.type } }));
    const keys = await c.keys();
    for (const k of keys.slice(0, Math.max(0, keys.length - KEEP))) await c.delete(k);
  } catch {
    // Full or unavailable: it still plays from memory this time.
  }
}

function load(url: string): Promise<string | null> {
  const known = loading.get(url);
  if (known) return known;
  const p = (async () => {
    let blob = await fromCache(url);
    if (!blob) {
      const res = await fetch(url).catch(() => null);
      if (!res?.ok) return null;
      blob = await res.blob();
      void toCache(url, blob);
    }
    const local = URL.createObjectURL(blob);
    ready.set(url, local);
    for (const l of listeners) l();
    return local;
  })().catch(() => null);
  loading.set(url, p);
  // A failure may be passing (offline): let a later call try again.
  void p.then((r) => r ?? loading.delete(url));
  return p;
}

/**
 * Downloads the files in order (put what plays first first), two at a time, and returns a lookup
 * from a file's URL to a local copy once it's in (the original URL until then).
 */
export function useClipCache(urls: string[]): (url: string) => string {
  const [, bump] = useState(0);
  const key = urls.join("\n");
  useEffect(() => {
    const changed = () => bump((n) => n + 1);
    listeners.add(changed);
    let stop = false;
    const queue = key ? key.split("\n").filter((u) => !ready.has(u)) : [];
    const worker = async () => {
      for (let u = queue.shift(); u && !stop; u = queue.shift()) await load(u);
    };
    void Promise.all([worker(), worker()]);
    return () => {
      stop = true;
      listeners.delete(changed);
    };
  }, [key]);
  return (url) => ready.get(url) ?? url;
}
