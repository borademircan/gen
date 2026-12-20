"use client";

import { useState, useSyncExternalStore } from "react";
import { Icon, type IconName } from "@/components/ui";
import { CollapseButton } from "../collapse-button";
import { AssistantMessages, PendingQuotes, type AssistantState } from "../assistant";
import { AssistantBox } from "./assistant-box";
import { Menu, useMenu } from "./menu";

export type Note = { id: number; text: string; icon: IconName };

// The side column's width, dragged by its left edge and remembered (shared by home and the other pages).
const WIDTH_KEY = "gen-side-width";
const MIN_W = 196;
const MAX_W = 1400;
const widthListeners = new Set<() => void>();
const subscribeWidth = (l: () => void) => {
  widthListeners.add(l);
  return () => void widthListeners.delete(l);
};
const readWidth = () => Number(window.localStorage.getItem(WIDTH_KEY)) || 0;
const clamp = (w: number) => Math.round(Math.max(MIN_W, Math.min(MAX_W, window.innerWidth - 600, w)));

function saveWidth(w: number | null) {
  if (w === null) window.localStorage.removeItem(WIDTH_KEY);
  else window.localStorage.setItem(WIDTH_KEY, String(clamp(w)));
  widthListeners.forEach((l) => l());
}

/** The column's width: the one you dragged it to, else `fallback`. */
export function useSideWidth(fallback: number) {
  const saved = useSyncExternalStore(subscribeWidth, readWidth, () => 0);
  return saved || fallback;
}

/** The drag handle on the column's left edge (arrow keys too; double-click goes back to the default). */
export function SideResizer({ width }: { width: number }) {
  function start(e: React.PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    const x0 = e.clientX;
    const move = (ev: PointerEvent) => saveWidth(width + (x0 - ev.clientX));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the side column"
      aria-valuenow={width}
      aria-valuemin={MIN_W}
      aria-valuemax={MAX_W}
      tabIndex={0}
      onPointerDown={start}
      onDoubleClick={() => saveWidth(null)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        saveWidth(width + (e.key === "ArrowLeft" ? 24 : -24));
      }}
      className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize transition-colors hover:bg-brand-mist/30 focus-visible:bg-brand-mist/40 focus-visible:outline-none"
    />
  );
}

function ago(iso: string) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  return `${Math.floor(s / 86400)} d`;
}

const WIDE = "(min-width: 1024px)";
const subscribeWide = (l: () => void) => {
  const m = window.matchMedia(WIDE);
  m.addEventListener("change", l);
  return () => m.removeEventListener("change", l);
};
/** True on screens wide enough for the side column to sit beside the page. */
export function useWide() {
  return useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches, () => true);
}

/** The column beside the page: recent activity and the assistant's chat with its own chat box. */
export function SideColumn({ a, notes, onNote, onClose }: { a: AssistantState; notes: Note[]; onNote: (text: string, icon: IconName) => void; onClose: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const menu = useMenu();

  async function remove() {
    const s = a.session;
    if (!s) return;
    const res = await fetch(`/api/agent/sessions/${s.id}`, { method: "DELETE" });
    setConfirming(false);
    if (!res.ok) return a.setError("Couldn't delete the chat");
    a.setSessions((list) => list.filter((x) => x.id !== s.id));
    a.setSession(null);
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-2">
      {notes.length > 0 && (
        <ul aria-label="Activity" className="space-y-1 px-0.5">
          {notes.map((n) => (
            <li key={n.id} className="flex items-start gap-1.5 text-micro text-ink-muted">
              <Icon name={n.icon} className="mt-px size-3 shrink-0 text-ink-faint" />
              <span className="min-w-0">{n.text}</span>
            </li>
          ))}
        </ul>
      )}
      <section aria-label="Assistant" className="relative flex min-h-0 flex-1 flex-col">
        <div className="flex items-center gap-1 px-0.5 pb-1 text-micro text-ink-faint">
          <Icon name="sparkles" className="size-3 shrink-0" />
          <button
            type="button"
            aria-haspopup="listbox"
            aria-label={`Chat: ${a.session?.title ?? "New chat"}`}
            title={a.session?.title ?? "Chats"}
            disabled={a.busy}
            onClick={(e) => menu.toggle("chats", e.currentTarget)}
            className="flex min-w-0 flex-1 items-center justify-between gap-1 rounded-chip px-1 py-0.5 text-left enabled:hover:bg-surface-3 enabled:hover:text-ink"
          >
            <span className="truncate">{a.session?.title ?? "Assistant"}</span>
            <Icon name="chevronDown" className="size-3 shrink-0" />
          </button>
          {a.session && !a.busy && (
            <>
              <button type="button" title="New chat" aria-label="New chat" onClick={() => a.setSession(null)} className="flex size-5 items-center justify-center rounded-chip hover:bg-surface-3 hover:text-ink">
                <Icon name="plus" className="size-3" />
              </button>
              {confirming ? (
                <button type="button" onClick={() => void remove()} onBlur={() => setConfirming(false)} autoFocus className="rounded-chip bg-danger-soft px-1.5 py-0.5 text-danger">
                  Delete?
                </button>
              ) : (
                <button
                  type="button"
                  title="Delete this chat"
                  aria-label="Delete this chat"
                  onClick={() => setConfirming(true)}
                  className="flex size-5 items-center justify-center rounded-chip hover:bg-surface-3 hover:text-danger"
                >
                  <Icon name="trash" className="size-3" />
                </button>
              )}
            </>
          )}
          <CollapseButton open side="right" label="the chat" onClick={onClose} />
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-x-hidden overflow-y-auto [overflow-anchor:none] px-0.5 pb-4 text-caption [mask-image:linear-gradient(to_bottom,transparent,#000_12px,#000_calc(100%-16px),transparent)] [scrollbar-width:thin]">
          <AssistantMessages
            a={a}
            end={a.setBottom}
            empty={
              <p className="pt-2 text-micro leading-relaxed text-ink-faint">
                Ask below to plan work, compare prices or start jobs.
              </p>
            }
          />
        </div>
        <PendingQuotes a={a} />
        <AssistantBox a={a} onNote={onNote} />
      </section>
      {menu.open?.key === "chats" && (
        <Menu
          anchor={menu.open.el}
          dir="down"
          title="Chats"
          onClose={menu.close}
          items={[
            { key: "new", label: "New chat", icon: <Icon name="plus" className="size-3.5 text-brand-mist" />, active: !a.session, onSelect: () => a.setSession(null) },
            ...(a.sessions.length ? [{ heading: "Recent" }] : []),
            ...a.sessions.map((s) => ({
              key: s.id,
              label: s.title.length > 42 ? `${s.title.slice(0, 41)}…` : s.title,
              note: ago(s.updatedAt),
              active: a.session?.id === s.id,
              onSelect: () => void a.openSession(s.id),
            })),
          ]}
        />
      )}
    </div>
  );
}
