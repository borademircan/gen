"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon, cn } from "@/components/ui";
import {
  KIND_ICON,
  NOTIFICATION_TABS,
  NOTIFICATIONS_CHANGED,
  OPEN_CHAT,
  timeAgo,
  type NotificationKind,
  type NotificationPage,
  type NotificationView,
  type UnreadCounts,
} from "@/lib/notifications-shared";

// The pieces the bell's menu and the /notifications page share: loading, marking read, a row, the tabs.

export type Tab = "all" | NotificationKind;
const POLL_MS = 20_000;

export const EMPTY_COUNTS: UnreadCounts = { all: 0, generation: 0, post: 0, chat: 0, page: 0, system: 0 };

/** Marks notifications read or unread on the server, and tells every open list. */
export async function markRead(which: { ids?: string[]; kind?: NotificationKind; all?: boolean }, read: boolean): Promise<UnreadCounts | null> {
  const res = await fetch("/api/notifications", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...which, read }) }).catch(() => null);
  const data = res?.ok ? ((await res.json()) as { unread: UnreadCounts }) : null;
  window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
  return data?.unread ?? null;
}

/**
 * A list of notifications for a tab, looked up again every 20 seconds while the page is visible and
 * whenever they change here. `more` loads the next older page (the full page's "Load more").
 */
export function useNotifications(tab: Tab, opts: { limit?: number; unreadOnly?: boolean; poll?: boolean } = {}) {
  const { limit = 10, unreadOnly = false, poll = true } = opts;
  const [items, setItems] = useState<NotificationView[]>([]);
  const [unread, setUnread] = useState<UnreadCounts>(EMPTY_COUNTS);
  const [hasMore, setHasMore] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const extra = useRef(0); // older pages loaded on top of the first
  const query = useCallback(
    (before?: string, n = limit) => {
      const q = new URLSearchParams({ limit: String(n) });
      if (tab !== "all") q.set("kind", tab);
      if (unreadOnly) q.set("unread", "1");
      if (before) q.set("before", before);
      return fetch(`/api/notifications?${q}`, { cache: "no-store" })
        .then((r) => (r.ok ? (r.json() as Promise<NotificationPage>) : null))
        .catch(() => null);
    },
    [tab, unreadOnly, limit],
  );

  const refresh = useCallback(async () => {
    // Keep however many are showing, so a refresh doesn't fold "Load more" back up.
    const page = await query(undefined, Math.min(100, limit + extra.current));
    if (!page) return;
    setItems(page.items);
    setUnread(page.unread);
    setHasMore(page.more);
    setLoaded(true);
  }, [query, limit]);

  useEffect(() => {
    extra.current = 0;
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const again = () => void refresh();
    window.addEventListener(NOTIFICATIONS_CHANGED, again);
    window.addEventListener("focus", again);
    const t = poll ? setInterval(() => document.visibilityState === "visible" && again(), POLL_MS) : undefined;
    return () => {
      window.removeEventListener(NOTIFICATIONS_CHANGED, again);
      window.removeEventListener("focus", again);
      if (t) clearInterval(t);
    };
  }, [refresh, poll]);

  const more = useCallback(async () => {
    const last = items.at(-1);
    if (!last) return;
    const page = await query(last.createdAt);
    if (!page) return;
    extra.current += page.items.length;
    setItems((xs) => [...xs, ...page.items.filter((p) => !xs.some((x) => x.id === p.id))]);
    setUnread(page.unread);
    setHasMore(page.more);
  }, [items, query]);

  /** Shows a read change straight away, then saves it. */
  const setRead = useCallback(async (ids: string[], read: boolean) => {
    setItems((xs) => xs.map((x) => (ids.includes(x.id) ? { ...x, read } : x)));
    const counts = await markRead({ ids }, read);
    if (counts) setUnread(counts);
  }, []);

  return { items, unread, hasMore, loaded, refresh, more, setRead };
}

/** Opens what a notification is about: its page, and for a chat the chat itself. */
export function useOpenNotification() {
  const router = useRouter();
  return useCallback(
    (n: NotificationView) => {
      if (!n.link) return;
      const url = new URL(n.link, window.location.origin);
      const chat = url.searchParams.get("chat");
      if (chat) {
        url.searchParams.delete("chat");
        const target = url.pathname + url.search;
        if (target === window.location.pathname + window.location.search) window.dispatchEvent(new CustomEvent(OPEN_CHAT, { detail: chat }));
        else router.push(`${target}${url.search ? "&" : "?"}chat=${chat}`);
        return;
      }
      router.push(n.link);
    },
    [router],
  );
}

const TONE: Record<NotificationView["tone"], string> = { info: "text-brand-mist", success: "text-success", error: "text-danger" };

/** One notification: its icon, title, a line of detail and when; a dot while unread; a read/unread switch. */
export function NotificationRow({ n, onOpen, onRead, compact = false }: { n: NotificationView; onOpen: (n: NotificationView) => void; onRead: (read: boolean) => void; compact?: boolean }) {
  return (
    <li className={cn("group relative flex items-start gap-2.5 rounded-control px-2 py-2 transition-colors hover:bg-white/[0.05]", !n.read && "bg-white/[0.03]")}>
      <span className={cn("mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full border border-line bg-surface-3", TONE[n.tone])} aria-hidden="true">
        <Icon name={KIND_ICON[n.kind]} className="size-3.5" />
      </span>
      <button type="button" onClick={() => onOpen(n)} className="min-w-0 flex-1 text-left outline-none focus-visible:underline" disabled={!n.link}>
        <span className={cn("block truncate text-caption", n.read ? "text-ink-soft" : "font-medium text-ink")}>{n.title}</span>
        {n.body && <span className={cn("block text-micro text-ink-muted", compact ? "truncate" : "line-clamp-2")}>{n.body}</span>}
        <span className="block text-micro text-ink-faint" title={new Date(n.createdAt).toLocaleString()}>
          {timeAgo(n.createdAt)}
        </span>
      </button>
      <button
        type="button"
        onClick={() => onRead(!n.read)}
        aria-label={n.read ? "Mark as unread" : "Mark as read"}
        data-tip={n.read ? "Mark as unread" : "Mark as read"}
        data-tip-pos="end"
        className="flex size-7 shrink-0 items-center justify-center rounded-full text-ink-faint hover:bg-white/8 hover:text-ink"
      >
        {n.read ? <span className="size-2 rounded-full border border-ink-faint" /> : <span className="size-2 rounded-full bg-brand-mist" />}
      </button>
    </li>
  );
}

/** The tabs: an icon each, with its unread count. Labels show beside the icons when `labels` (the full page). */
export function NotificationTabs({ tab, onTab, unread, labels = false }: { tab: Tab; onTab: (t: Tab) => void; unread: UnreadCounts; labels?: boolean }) {
  return (
    <div role="tablist" aria-label="Kinds of notification" className="flex gap-1 overflow-x-auto [scrollbar-width:none]">
      {NOTIFICATION_TABS.map((t) => {
        const n = unread[t.key];
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            aria-label={`${t.label}${n ? `, ${n} unread` : ""}`}
            data-tip={labels ? undefined : t.label}
            onClick={() => onTab(t.key)}
            className={cn(
              "relative flex h-8 shrink-0 items-center gap-1.5 rounded-control px-2.5 text-caption transition-colors",
              tab === t.key ? "bg-white/[0.1] text-ink" : "text-ink-muted hover:bg-white/[0.05] hover:text-ink",
            )}
          >
            <Icon name={t.icon} className="size-4" />
            {labels && <span>{t.label}</span>}
            {n > 0 && <span className="min-w-4 rounded-full bg-brand-mist px-1 text-center font-mono text-[10px] leading-4 font-semibold text-canvas tabular-nums">{n > 99 ? "99+" : n}</span>}
          </button>
        );
      })}
    </div>
  );
}
