"use client";

import { useEffect, useRef } from "react";

/**
 * A live build's state as it changes: streamed from `url?stream=1` (pushed within a tenth of a second),
 * or, when the stream can't connect, polled from `url` every `pollMs`. `onData` gets each new state
 * (null once there's no build); return true from it to stop listening (the build is over).
 */
export function useLiveBuild<T>(url: string | null, onData: (build: T | null) => boolean | void, pollMs = 700) {
  const cb = useRef(onData);
  useEffect(() => {
    cb.current = onData;
  });
  useEffect(() => {
    if (!url) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let es: EventSource | null = null;
    const take = (b: T | null) => live && cb.current(b) === true;
    const poll = async () => {
      const data = (await fetch(url, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)) as { build: T | null } | null;
      if (!live) return;
      if (data && take(data.build ?? null)) return;
      timer = setTimeout(poll, pollMs);
    };
    let got = false;
    if (typeof EventSource !== "undefined") {
      es = new EventSource(`${url}${url.includes("?") ? "&" : "?"}stream=1`);
      es.onmessage = (e) => {
        got = true;
        let data: { build: T | null } | null = null;
        try {
          data = JSON.parse(e.data);
        } catch {
          return;
        }
        if (data && take(data.build ?? null)) es?.close();
      };
      es.onerror = () => {
        // The stream ended or couldn't connect: carry on by polling.
        es?.close();
        es = null;
        if (live) timer = setTimeout(poll, got ? 300 : 0);
      };
    } else void poll();
    return () => {
      live = false;
      es?.close();
      clearTimeout(timer);
    };
  }, [url, pollMs]);
}
