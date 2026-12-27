"use client";

import { useEffect, useRef } from "react";
import { NOTIFICATIONS_CHANGED, type NotificationPage } from "@/lib/notifications-shared";
import { alertsOn } from "../job-alerts";
import { playChime, serviceWorker, showBrowserNotification, soundOn, unlockSound } from "./browser-alerts";

const POLL_MS = 15_000;
/** At most this many browser notifications at once; more become one "and N more". */
const MAX_POPUPS = 3;

/** You aren't looking at Gen: its tab is hidden, or you're in another window or app. */
const away = () => document.hidden || !document.hasFocus();

/**
 * Watches for new notifications (mounted once, in the layout): plays the chime and, while you're
 * away from Gen, shows a browser notification for each. What was already there on load stays quiet.
 * A reply from the Assistant only chimes when you aren't looking: otherwise you're watching it arrive.
 */
export function NotificationAlerts() {
  const since = useRef<string | null>(null);

  useEffect(() => {
    unlockSound();
    void serviceWorker();
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function check() {
      const page = await fetch("/api/notifications?limit=10&unread=1", { cache: "no-store" })
        .then((r) => (r.ok ? (r.json() as Promise<NotificationPage>) : null))
        .catch(() => null);
      if (stopped || !page) return;
      const newest = page.items[0]?.createdAt ?? null;
      // The first look only sets where "new" starts.
      if (since.current === null) {
        since.current = newest ?? new Date().toISOString();
        return;
      }
      const fresh = page.items.filter((n) => n.createdAt > since.current!);
      if (newest && newest > since.current) since.current = newest;
      if (!fresh.length) return;
      window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
      const gone = away();
      const loud = fresh.filter((n) => gone || n.kind !== "chat");
      if (loud.length && soundOn()) void playChime();
      if (!gone || !alertsOn()) return;
      for (const n of fresh.slice(0, MAX_POPUPS)) await showBrowserNotification(`Gen: ${n.title}`, { body: n.body, tag: n.id, url: n.link });
      if (fresh.length > MAX_POPUPS) await showBrowserNotification(`Gen: ${fresh.length - MAX_POPUPS} more notifications`, { tag: "gen-more", url: "/notifications" });
    }

    const run = async () => {
      await check();
      if (!stopped) timer = setTimeout(run, POLL_MS);
    };
    void run();
    const again = () => void check();
    window.addEventListener("focus", again);
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener("focus", again);
    };
  }, []);

  return null;
}
