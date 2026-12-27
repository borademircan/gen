"use client";

import { useEffect } from "react";

const BEAT_MS = 20_000;

/**
 * Tells the server this chat is on screen while `showing` and the tab is visible (every 20 s), and
 * when it stops: a reply finishing in a chat you're looking at then makes no notification.
 */
export function useChatPresence(sessionId: string | undefined, showing: boolean) {
  useEffect(() => {
    if (!sessionId || !showing) return;
    const url = `/api/agent/sessions/${sessionId}/viewing`;
    const say = (viewing: boolean) => {
      const body = JSON.stringify({ viewing });
      // Leaving: a beacon still gets through while the page closes.
      if (!viewing && navigator.sendBeacon?.(url, new Blob([body], { type: "application/json" }))) return;
      void fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => {});
    };
    const beat = () => say(document.visibilityState === "visible");
    beat();
    const t = setInterval(() => document.visibilityState === "visible" && say(true), BEAT_MS);
    document.addEventListener("visibilitychange", beat);
    window.addEventListener("pagehide", () => say(false));
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", beat);
      say(false);
    };
  }, [sessionId, showing]);
}
