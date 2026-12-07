"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { GenerationView } from "@/lib/generations";

const TERMINAL = new Set(["succeeded", "failed"]);

/**
 * Keeps a list of generations live: opens a server-sent-events stream for each one that's
 * still running, and refreshes the page (spend meters) when one finishes.
 */
export function useGenerationStreams(initial: GenerationView[]) {
  const router = useRouter();
  const [live, setLive] = useState<Record<string, GenerationView>>({});
  const streams = useRef(new Map<string, EventSource>());

  const watch = useCallback(
    (id: string) => {
      if (streams.current.has(id)) return;
      const es = new EventSource(`/api/generations/${id}/events`);
      streams.current.set(id, es);
      es.addEventListener("update", (ev) => {
        const view = JSON.parse((ev as MessageEvent).data) as GenerationView;
        setLive((prev) => ({ ...prev, [view.id]: view }));
        if (TERMINAL.has(view.status)) {
          es.close();
          streams.current.delete(id);
          router.refresh();
        }
      });
      es.addEventListener("error", () => {
        // The server closes the stream when the job finishes; stop the browser from reconnecting.
        es.close();
        streams.current.delete(id);
      });
    },
    [router],
  );

  // Also when the page is refreshed with new jobs (one started from the chat, say).
  useEffect(() => {
    initial.filter((g) => !TERMINAL.has(g.status)).forEach((g) => watch(g.id));
  }, [initial, watch]);

  useEffect(() => {
    const open = streams.current;
    return () => open.forEach((es) => es.close());
  }, []);

  const items = useMemo(() => {
    const byId = new Map(initial.map((g) => [g.id, g]));
    for (const [id, v] of Object.entries(live)) byId.set(id, v);
    return [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [initial, live]);

  const add = useCallback(
    (view: GenerationView) => {
      setLive((prev) => ({ ...prev, [view.id]: view }));
      watch(view.id);
    },
    [watch],
  );

  return { items, add };
}

type PostResult = { ok: true; generation: GenerationView } | { ok: false; error: string };

/** POSTs to a generations endpoint and turns errors (including cap refusals) into a message. */
export async function postGeneration(url: string, body?: unknown): Promise<PostResult> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) return { ok: false, error: data.error ?? "Something went wrong" };
    return { ok: true, generation: data.generation as GenerationView };
  } catch {
    return { ok: false, error: "Network error. Check your connection and try again." };
  }
}
