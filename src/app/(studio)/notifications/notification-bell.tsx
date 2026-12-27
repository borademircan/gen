"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Icon, cn } from "@/components/ui";
import { NOTIFICATION_TABS, type NotificationView } from "@/lib/notifications-shared";
import { setSound, soundOn, SOUND_CHANGED } from "./browser-alerts";
import { markRead, NotificationRow, NotificationTabs, useNotifications, useOpenNotification, type Tab } from "./notification-parts";

/**
 * The bell at the top of the menu, beside its collapse button, with the unread count. It opens the
 * last ten, with a tab per kind (an icon each, with its own count), read/unread switches, "Mark all
 * read" and "View all".
 */
export function NotificationBell({ boxed = false }: { /** The phone's floating version, beside the menu button: framed like it. */ boxed?: boolean }) {
  // The button the dropdown hangs from, while it's open.
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const open = Boolean(anchor);
  const close = () => setAnchor(null);
  const [tab, setTab] = useState<Tab>("all");
  const { items, unread, loaded, setRead } = useNotifications(tab, { limit: 10 });
  const openOne = useOpenNotification();
  const count = unread.all;
  const sound = useSyncExternalStore(subscribeSound, soundOn, () => true);

  const pick = (n: NotificationView) => {
    if (!n.read) void setRead([n.id], true);
    close();
    openOne(n);
  };

  return (
    <>
      <button
        type="button"
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Notifications${count ? `, ${count} unread` : ""}`}
        data-tip={`Notifications${count ? ` · ${count} unread` : ""}`}
        data-tip-pos="bottom"
        className={cn(
          "relative flex shrink-0 items-center justify-center transition-colors hover:text-ink",
          boxed ? "size-9 rounded-control border border-line bg-surface-2/90 text-ink backdrop-blur" : "size-8 rounded-full hover:bg-white/8",
          !boxed && (open ? "bg-white/8 text-ink" : "text-ink-muted"),
        )}
      >
        <Icon name="bell" className="size-[18px]" />
        {count > 0 && (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-brand-mist px-1 text-center font-mono text-[10px] leading-4 font-semibold text-canvas tabular-nums ring-2 ring-surface-1"
          >
            {count > 99 ? "99+" : count}
          </span>
        )}
      </button>
      {anchor && (
        <Panel anchor={anchor} onClose={close}>
          <div className="flex items-center justify-between gap-2 px-3 pt-3 pb-2">
            <h2 className="flex items-center gap-1 text-body font-medium text-ink">
              Notifications
              <button
                type="button"
                onClick={() => setSound(!sound)}
                aria-pressed={sound}
                aria-label={sound ? "Sound on: turn it off" : "Sound off: turn it on"}
                data-tip={sound ? "Sound on" : "Sound off"}
                className={cn("flex size-7 items-center justify-center rounded-full hover:bg-white/8", sound ? "text-ink-soft" : "text-ink-faint")}
              >
                <span className="relative">
                  <Icon name="volume" className="size-3.5" />
                  {!sound && <span aria-hidden="true" className="absolute top-1/2 left-1/2 h-px w-4 -translate-x-1/2 -translate-y-1/2 -rotate-45 bg-current" />}
                </span>
              </button>
            </h2>
            <button
              type="button"
              onClick={() => void markRead(tab === "all" ? { all: true } : { kind: tab }, true)}
              disabled={!unread[tab]}
              className="text-micro text-brand-mist hover:underline disabled:text-ink-faint disabled:no-underline"
            >
              Mark {tab === "all" ? "all" : NOTIFICATION_TABS.find((t) => t.key === tab)!.label.toLowerCase()} read
            </button>
          </div>
          <div className="border-b border-line px-2 pb-2">
            <NotificationTabs tab={tab} onTab={setTab} unread={unread} />
          </div>
          <ul className="max-h-[min(calc(100vh-14rem),28rem)] overflow-y-auto p-1.5" aria-label="Latest notifications">
            {loaded && items.length === 0 && <li className="px-3 py-8 text-center text-caption text-ink-faint">Nothing here yet.</li>}
            {!loaded && <li className="px-3 py-8 text-center text-caption text-ink-faint">Loading…</li>}
            {items.map((n) => (
              <NotificationRow key={n.id} n={n} compact onOpen={pick} onRead={(read) => void setRead([n.id], read)} />
            ))}
          </ul>
          <div className="border-t border-line p-1.5">
            <Link
              href={tab === "all" ? "/notifications" : `/notifications?tab=${tab}`}
              onClick={close}
              className="flex items-center justify-center gap-1.5 rounded-control py-2 text-caption font-medium text-ink hover:bg-white/[0.05]"
            >
              View all <Icon name="chevronRight" className="size-3.5" />
            </Link>
          </div>
        </Panel>
      )}
    </>
  );
}

const subscribeSound = (on: () => void) => {
  window.addEventListener(SOUND_CHANGED, on);
  return () => window.removeEventListener(SOUND_CHANGED, on);
};

/** The dropdown, under the bell (kept on screen; full width on phones). Esc or a click outside closes it. */
function Panel({ anchor, onClose, children }: { anchor: HTMLElement; onClose: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; width: number } | null>(null);

  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.getBoundingClientRect();
      const width = Math.min(380, window.innerWidth - 16);
      const left = Math.max(8, Math.min(r.left - 8, window.innerWidth - width - 8));
      setPos({ left, top: r.bottom + 8, width });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor]);

  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (box.current?.contains(e.target as Node) || anchor.contains(e.target as Node)) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      onClose();
      anchor.focus();
    };
    window.addEventListener("pointerdown", down);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("keydown", key);
    };
  }, [anchor, onClose]);

  return createPortal(
    <div
      ref={box}
      role="dialog"
      aria-label="Notifications"
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? 0, width: pos?.width }}
      className="fixed z-[90] overflow-hidden rounded-card border border-line-strong bg-surface-2 text-ink shadow-float"
    >
      {children}
    </div>,
    document.body,
  );
}
