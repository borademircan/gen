"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { JobActivity } from "@/lib/generations";
import { jobChanges, type SeenJobs } from "./job-changes";

const WHAT: Record<JobActivity["kind"], string> = {
  image: "Image",
  video: "Video",
  lipsync: "Talking clip",
  tts: "Voice track",
  train: "Character training",
  llm: "Text",
};
const FAST_MS = 5_000; // while one of your jobs is running
const SLOW_MS = 30_000; // otherwise
const TOAST_MS = 10_000;

type Toast = { id: string; text: string; detail: string; href: string | null; failed: boolean };

const ASKED_KEY = "gen-alerts-asked";
const OFF_KEY = "gen-alerts-off"; // switched off in Settings, though the browser allows them
const noSubscribe = () => () => {};
type Permission = NotificationPermission | "unsupported";

// Desktop-alert permission, the switch, and whether we've asked once, shared by the load prompt and Settings.
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const readPermission = (): Permission => (typeof Notification === "undefined" ? "unsupported" : Notification.permission);
const readAsked = () => window.localStorage.getItem(ASKED_KEY) === "1";
const readOn = () => readPermission() === "granted" && window.localStorage.getItem(OFF_KEY) !== "1";
/** You aren't looking at Gen: its tab is hidden, or you're in another window or app. */
const away = () => document.hidden || !document.hasFocus();

function notify(title: string, body: string, tag: string, onClick?: () => void) {
  try {
    const n = new Notification(title, { body, tag });
    n.onclick = () => {
      window.focus();
      onClick?.();
      n.close();
    };
  } catch {
    // Android's Chrome has Notification but won't let a page make one. The note in the page still shows.
  }
}

/** The browser's answer for desktop alerts ("unsupported" on the server and in browsers without them). */
export function useAlertPermission(): Permission {
  return useSyncExternalStore(subscribe, readPermission, () => "unsupported" as const);
}

/** Whether desktop alerts are on in this browser: allowed by it, and not switched off here. */
export function useAlertsOn(): boolean {
  return useSyncExternalStore(subscribe, readOn, () => false);
}

/**
 * Switches desktop alerts on or off in this browser. Turning them on asks the browser the first time
 * (needs a click), then shows one, so you see right away whether your computer lets them through.
 */
export async function setAlerts(on: boolean) {
  if (typeof Notification === "undefined") return;
  if (on) {
    window.localStorage.removeItem(OFF_KEY);
    if (Notification.permission === "default") await Notification.requestPermission();
    if (readOn()) notify("Gen: desktop alerts are on", "You'll get one like this when a job finishes while you're away from Gen.", "gen-alerts-on");
  } else {
    window.localStorage.setItem(OFF_KEY, "1");
  }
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
 * notification when you're in another tab, window or app (asked once on load; the switch is in Settings).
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
  const seen = useRef<SeenJobs | null>(null);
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
      if (!away()) return;
      unseen.current += 1;
      baseTitle.current ??= document.title;
      document.title = `(${unseen.current}) ${baseTitle.current}`;
      if (readOn()) notify(`Gen: ${text}`, detail, j.id, () => href && window.location.assign(href));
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
        const { finished, moved, next } = jobChanges(jobs, seen.current);
        seen.current = next;
        finished.forEach(announce);
        // The page's lists (All work, the library, projects, episodes…) show the job that started or finished.
        if (moved) router.refresh();
      }
      timer = setTimeout(poll, seen.current?.running.size ? FAST_MS : SLOW_MS);
    }

    function onBack() {
      if (away()) return;
      unseen.current = 0;
      if (baseTitle.current !== null) document.title = baseTitle.current;
      baseTitle.current = null;
    }

    void poll();
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("focus", onBack);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("focus", onBack);
    };
  }, [router]);

  async function turnOn() {
    setAsked();
    await setAlerts(true);
  }

  // Drawn at the page's top level: inside the sidebar (where this is mounted) the notes would be
  // clipped by it and hidden behind the page.
  if (!mounted) return null;
  return createPortal(
    <>
      {prompt && (
        <div role="dialog" aria-label="Desktop alerts" className="glass-3 fixed bottom-4 left-4 z-50 w-80 max-w-[calc(100vw-2rem)] animate-rise rounded-card p-3.5 text-body">
          <p className="font-medium text-ink">Get an alert when a job finishes?</p>
          <p className="mt-1 text-caption text-ink-muted">A desktop notification when an image or video is ready while you&apos;re away from Gen. You can change this later in Settings.</p>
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
