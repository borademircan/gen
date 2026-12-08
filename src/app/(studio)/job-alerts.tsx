"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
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
const FAST_MS = 10_000; // while one of your jobs is running
const SLOW_MS = 30_000; // otherwise
const TOAST_MS = 10_000;

type Toast = { id: string; text: string; detail: string; href: string | null; failed: boolean };

const noSubscribe = () => () => {};
const readPermission = (): NotificationPermission | "unsupported" => (typeof Notification === "undefined" ? "unsupported" : Notification.permission);

function hrefFor(j: JobActivity): string | null {
  if (j.kind === "image" || j.kind === "video" || j.kind === "lipsync") return `/library/${j.id}`;
  if (j.kind === "tts") return "/voice";
  return null;
}

/**
 * Tells you when a job you started finishes: a note in the corner of the page, and a desktop
 * notification when the tab is in the background (once you've allowed them with the bell).
 * Polls your own jobs: every 10 s while one is running, every 30 s otherwise.
 */
export function JobAlerts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  // The browser's answer, read after hydration ("unsupported" on the server); replaced once you answer the bell.
  const stored = useSyncExternalStore(noSubscribe, readPermission, () => "unsupported" as const);
  const [answered, setAnswered] = useState<NotificationPermission | null>(null);
  const permission = answered ?? stored;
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
        for (const j of jobs) {
          if (PENDING.has(j.status)) now.add(j.id);
          // Only jobs seen running in this tab: nothing is announced for what finished before it opened.
          else if (!first && was.has(j.id)) announce(j);
        }
        watching.current = now;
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
  }, []);

  async function askPermission() {
    if (typeof Notification === "undefined") return;
    setAnswered(await Notification.requestPermission());
  }

  const bellTitle =
    permission === "granted"
      ? "Desktop alerts are on: you'll get one when a job finishes while Gen is in the background"
      : permission === "denied"
        ? "Desktop alerts are blocked for this site. Allow notifications in the browser's site settings to get them."
        : "Turn on desktop alerts for when a job finishes";

  return (
    <>
      {permission !== "unsupported" && (
        <button
          type="button"
          onClick={askPermission}
          disabled={permission !== "default"}
          title={bellTitle}
          aria-label={bellTitle}
          className={`flex items-center justify-center rounded-md px-3 py-1.5 md:justify-start md:group-data-[collapsed=true]:justify-center md:group-data-[collapsed=true]:px-0 ${
            permission === "granted" ? "text-white/70" : "text-white/40 hover:bg-white/10 hover:text-white"
          } disabled:cursor-default`}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z M10 20.5a2 2 0 0 0 4 0" />
            {permission !== "granted" && <path d="M4 4l16 16" />}
          </svg>
        </button>
      )}
      <div aria-live="polite" className="pointer-events-none fixed bottom-4 left-4 z-50 flex w-72 max-w-[calc(100vw-2rem)] flex-col gap-2">
        {toasts.map((t) => (
          <div key={t.id} className="pointer-events-auto rounded-lg border border-white/15 bg-neutral-900/95 p-3 text-sm shadow-lg">
            <div className="flex items-start justify-between gap-2">
              <p className={t.failed ? "font-medium text-red-300" : "font-medium text-emerald-300"}>{t.text}</p>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
                title="Dismiss"
                aria-label="Dismiss"
                className="text-white/40 hover:text-white"
              >
                ×
              </button>
            </div>
            <p className="mt-1 line-clamp-2 text-xs text-white/60">{t.detail}</p>
            {t.href && (
              <Link href={t.href} className="mt-2 inline-block text-xs text-white/80 underline hover:text-white">
                Open
              </Link>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
