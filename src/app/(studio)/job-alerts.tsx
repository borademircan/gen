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
          className={`flex items-center justify-center rounded-control px-3 py-2 transition-colors md:justify-start md:group-data-[collapsed=true]:justify-center md:group-data-[collapsed=true]:px-0 ${
            permission === "granted" ? "text-success" : "text-ink-faint hover:bg-white/[0.05] hover:text-ink"
          } disabled:cursor-default`}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-[18px] shrink-0" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z M10 20.5a2 2 0 0 0 4 0" />
            {permission !== "granted" && <path d="M4 4l16 16" />}
          </svg>
        </button>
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
    </>
  );
}
