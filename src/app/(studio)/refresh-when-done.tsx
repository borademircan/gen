"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Keeps a server-rendered page live: listens to the status stream of each in-progress
 * generation and re-renders the page whenever one changes (queued → generating → done).
 * Renders nothing. Pass only ids that aren't finished yet.
 */
export function RefreshWhenDone({ ids }: { ids: string[] }) {
  const router = useRouter();
  const key = ids.join(",");

  useEffect(() => {
    if (!key) return;
    const streams = key.split(",").map((id) => {
      const es = new EventSource(`/api/generations/${id}/events`);
      let lastStatus: string | null = null;
      es.addEventListener("update", (ev) => {
        const { status } = JSON.parse((ev as MessageEvent).data) as { status: string };
        if (lastStatus !== null && status !== lastStatus) router.refresh();
        lastStatus = status;
        if (status === "succeeded" || status === "failed") {
          es.close();
          router.refresh();
        }
      });
      // The server ends the stream when the job finishes; don't let the browser reconnect.
      es.addEventListener("error", () => es.close());
      return es;
    });
    return () => streams.forEach((es) => es.close());
  }, [key, router]);

  return null;
}
