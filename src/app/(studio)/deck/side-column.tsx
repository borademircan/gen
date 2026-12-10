"use client";

import { useState, useSyncExternalStore } from "react";
import { Icon, type IconName } from "@/components/ui";
import { AssistantMessages, PendingQuotes, type AssistantState } from "../assistant";
import { AssistantBox } from "./assistant-box";
import type { ChatSummary } from "./chat-box";
import { Menu, useMenu } from "./menu";

export type Note = { id: number; text: string; icon: IconName };

// The side column's width, dragged by its left edge and remembered (shared by home and the other pages).
const WIDTH_KEY = "gen-side-width";
const MIN_W = 196;
const MAX_W = 640;
const widthListeners = new Set<() => void>();
const subscribeWidth = (l: () => void) => {
  widthListeners.add(l);
  return () => void widthListeners.delete(l);
};
const readWidth = () => Number(window.localStorage.getItem(WIDTH_KEY)) || 0;
const clamp = (w: number) => Math.round(Math.max(MIN_W, Math.min(MAX_W, window.innerWidth - 360, w)));

function saveWidth(w: number | null) {
  if (w === null) window.localStorage.removeItem(WIDTH_KEY);
  else window.localStorage.setItem(WIDTH_KEY, String(clamp(w)));
  widthListeners.forEach((l) => l());
}

// The details slot: a page (the video studio) shows its own settings here, above the chat, by
// rendering into this element with a portal. Null while no side column with a slot is on screen.
let slotEl: HTMLElement | null = null;
const slotListeners = new Set<() => void>();
function setSlot(el: HTMLElement | null) {
  if (slotEl === el) return;
  slotEl = el;
  slotListeners.forEach((l) => l());
}
const subscribeSlot = (l: () => void) => {
  slotListeners.add(l);
  return () => void slotListeners.delete(l);
};

/** Where to portal a page's details into the side column, or null to show them on the page instead. */
export function useDetailsSlot() {
  return useSyncExternalStore(subscribeSlot, () => slotEl, () => null);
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

/** The column beside the page: what the chosen type does, recent activity, and the assistant's chat with its own chat box. */
export function SideColumn({ a, summary, notes, onNote, slot = false }: { a: AssistantState; summary: ChatSummary | null; notes: Note[]; onNote: (text: string, icon: IconName) => void; slot?: boolean }) {
  const [cardOpen, setCardOpen] = useState(true);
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
    window.localStorage.removeItem("gen-last-chat");
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-2">
      {slot && <div ref={setSlot} aria-label="Details" className="max-h-[62%] shrink-0 overflow-y-auto [scrollbar-width:thin] empty:hidden" />}
      {!slot && summary && (
        <section aria-label="Details" className="rounded-card border border-line bg-surface-2/80 p-2.5 text-caption">
          <div className="flex items-center gap-1.5">
            <Icon name={summary.icon} className="size-3.5 text-brand-mist" />
            <h2 className="flex-1 font-medium text-ink">{summary.name}</h2>
            <button
              type="button"
              aria-label={cardOpen ? "Hide details" : "Show details"}
              title={cardOpen ? "Hide details" : "Show details"}
              onClick={() => setCardOpen((o) => !o)}
              className="flex size-5 items-center justify-center rounded-chip text-ink-muted hover:bg-surface-3 hover:text-ink"
            >
              <Icon name={cardOpen ? "minus" : "plus"} className="size-3" />
            </button>
          </div>
          {cardOpen && (
            <>
              <p className="mt-1.5 text-micro leading-relaxed text-ink-muted">{summary.desc}</p>
              {summary.rows.length > 0 && (
                <dl className="mt-2 space-y-0.5 text-micro">
                  {summary.rows.map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-2">
                      <dt className="text-ink-faint">{k}</dt>
                      <dd className="truncate text-right text-ink-soft">{v}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {summary.price && <p className="mt-2 font-mono text-micro text-ink">{summary.price}</p>}
              <p className="mt-2 border-t border-line pt-1.5 text-micro text-ink-faint">{summary.tip}</p>
            </>
          )}
        </section>
      )}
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
            className="flex min-w-0 flex-1 items-center gap-1 rounded-chip px-1 py-0.5 text-left enabled:hover:bg-surface-3 enabled:hover:text-ink"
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
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-x-hidden overflow-y-auto px-0.5 pb-4 text-caption [mask-image:linear-gradient(to_bottom,transparent,#000_12px,#000_calc(100%-16px),transparent)] [scrollbar-width:thin]">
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
