"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { JobActivity } from "@/lib/generations";

const WHAT: Record<JobActivity["kind"], string> = {
  image: "Image",
  video: "Video",
  lipsync: "Talking clip",
  tts: "Voice track",
  train: "Character training",
  llm: "Text",
};
const PENDING = new Set<JobActivity["status"]>(["queued", "running", "finalizing"]);
const FAST_MS = 5_000; // while one of your jobs is running
const SLOW_MS = 30_000; // otherwise
const TOAST_MS = 10_000;

type Toast = { id: string; text: string; detail: string; href: string | null; failed: boolean };

const ASKED_KEY = "gen-alerts-asked";
const noSubscribe = () => () => {};
type Permission = NotificationPermission | "unsupported";

// Desktop-alert permission and whether we've asked once, shared by the load prompt and Settings.
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const readPermission = (): Permission => (typeof Notification === "undefined" ? "unsupported" : Notification.permission);
const readAsked = () => window.localStorage.getItem(ASKED_KEY) === "1";

/** The browser's answer for desktop alerts ("unsupported" on the server and in browsers without them). */
export function useAlertPermission(): Permission {
  return useSyncExternalStore(subscribe, readPermission, () => "unsupported" as const);
}

/** Asks the browser for desktop alerts (needs a click), and updates everything showing the state. */
export async function requestAlerts() {
  if (typeof Notification === "undefined") return;
  await Notification.requestPermission();
  changed();
}

function setAsked() {
  window.localStorage.setItem(ASKED_KEY, "1");
  changed();
}

function hrefFor(j: JobActivity): string | null {
  if (j.kind === "image" || j.kind === "video" || j.kind === "lipsync") return `/library/${j.id}`;
  if (j.kind === "tts") return "/voice";
  return null;
}

/**
 * Tells you when a job you started finishes: a note in the corner of the page, and a desktop
 * notification when the tab is in the background (once allowed: asked once on load, or in Settings).
 * Polls your own jobs: every 5 s while one is running, every 30 s otherwise. When one starts or
 * finishes, the page is refreshed so its lists show it.
 */
export function JobAlerts() {
  const router = useRouter();
  // False while rendering on the server and hydrating, so the portal only appears in the browser.
  const mounted = useSyncExternalStore(noSubscribe, () => true, () => false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const permission = useAlertPermission();
  // Asked once per browser: shown on load only while alerts are off and you haven't answered.
  const asked = useSyncExternalStore(subscribe, readAsked, () => true);
  const prompt = permission === "default" && !asked;
  const watching = useRef<Set<string> | null>(null);
  const unseen = useRef(0);
  const baseTitle = useRef<string | null>(null);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function announce(j: JobActivity) {
      const failed = j.status === "failed";
      const text = `${WHAT[j.kind]} ${failed ? "failed" : "ready"}`;
      const detail = j.prompt || j.modelName;
      const href = hrefFor(j);
      setToasts((prev) => [...prev.slice(-3), { id: j.id, text, detail, href, failed }]);
      setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== j.id)), TOAST_MS);
      if (!document.hidden) return;
      unseen.current += 1;
      baseTitle.current ??= document.title;
      document.title = `(${unseen.current}) ${baseTitle.current}`;
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        const n = new Notification(`Gen: ${text}`, { body: detail, tag: j.id });
        n.onclick = () => {
          window.focus();
          if (href) window.location.assign(href);
          n.close();
        };
      }
    }

    async function poll() {
      let jobs: JobActivity[] | null = null;
      try {
        const res = await fetch("/api/generations/activity", { cache: "no-store" });
        if (res.ok) jobs = ((await res.json()) as { jobs: JobActivity[] }).jobs;
      } catch {
        // Offline or the server restarting: try again on the next round.
      }
      if (stopped) return;
      if (jobs) {
        const first = watching.current === null;
        const was = watching.current ?? new Set<string>();
        const now = new Set<string>();
        let moved = false;
        for (const j of jobs) {
          if (PENDING.has(j.status)) {
            now.add(j.id);
            // Started since the last check (from anywhere: a chat, another tab, a board).
            if (!first && !was.has(j.id)) moved = true;
          }
          // Only jobs seen running in this tab: nothing is announced for what finished before it opened.
          else if (!first && was.has(j.id)) {
            announce(j);
            moved = true;
          }
        }
        watching.current = now;
        // The page's lists (All work, the library, projects, episodes…) show the job that started or finished.
        if (moved) router.refresh();
      }
      timer = setTimeout(poll, watching.current?.size ? FAST_MS : SLOW_MS);
    }

    function onVisible() {
      if (document.hidden) return;
      unseen.current = 0;
      if (baseTitle.current !== null) document.title = baseTitle.current;
      baseTitle.current = null;
    }

    void poll();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [router]);

  async function turnOn() {
    setAsked();
    await requestAlerts();
  }

  // Drawn at the page's top level: inside the sidebar (where this is mounted) the notes would be
  // clipped by it and hidden behind the page.
  if (!mounted) return null;
  return createPortal(
    <>
      {prompt && (
        <div role="dialog" aria-label="Desktop alerts" className="glass-3 fixed bottom-4 left-4 z-50 w-80 max-w-[calc(100vw-2rem)] animate-rise rounded-card p-3.5 text-body">
          <p className="font-medium text-ink">Get an alert when a job finishes?</p>
          <p className="mt-1 text-caption text-ink-muted">A desktop notification when an image or video is ready while Gen is in the background. You can change this later in Settings.</p>
          <div className="mt-3 flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={setAsked}>
              Not now
            </Button>
            <Button size="sm" variant="primary" onClick={turnOn}>
              Turn on
            </Button>
          </div>
        </div>
      )}
      <div aria-live="polite" className="pointer-events-none fixed bottom-4 left-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2">
        {toasts.map((t) => (
          <div key={t.id} className="glass-3 pointer-events-auto animate-rise rounded-card p-3.5 text-body">
            <div className="flex items-start justify-between gap-2">
              <p className={`flex items-center gap-2 font-medium ${t.failed ? "text-danger" : "text-success"}`}>
                <span aria-hidden="true" className={`size-2 rounded-full ${t.failed ? "bg-danger" : "bg-success shadow-glow-success"}`} />
                {t.text}
              </p>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
                aria-label="Dismiss"
                data-tip="Dismiss"
                data-tip-pos="end"
                className="flex size-6 items-center justify-center rounded-full text-ink-faint hover:bg-white/8 hover:text-ink"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
                  <path d="M6 6l12 12 M18 6 6 18" />
                </svg>
              </button>
            </div>
            <p className="mt-1 line-clamp-2 text-caption text-ink-muted">{t.detail}</p>
            {t.href && (
              <Link href={t.href} className="mt-2.5 inline-flex h-7 items-center rounded-full bg-white/8 px-3 text-caption font-medium text-ink hover:bg-white/14">
                Open
              </Link>
            )}
          </div>
        ))}
      </div>
    </>,
    document.body,
  );
}
