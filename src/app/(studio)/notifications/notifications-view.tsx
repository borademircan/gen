"use client";

import { useState } from "react";
import { Button, PageHeader, cn } from "@/components/ui";
import { NOTIFICATION_TABS, type NotificationView } from "@/lib/notifications-shared";
import { markRead, NotificationRow, NotificationTabs, useNotifications, useOpenNotification, type Tab } from "./notification-parts";

/** The full list behind "View all". */
export function NotificationsView({ initialTab }: { initialTab: Tab }) {
  const [tab, setTabState] = useState<Tab>(initialTab);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const { items, unread, hasMore, loaded, more, setRead } = useNotifications(tab, { limit: 30, unreadOnly });
  const openOne = useOpenNotification();
  const [loadingMore, setLoadingMore] = useState(false);
  const label = NOTIFICATION_TABS.find((t) => t.key === tab)!.label;

  const setTab = (t: Tab) => {
    setTabState(t);
    const url = new URL(window.location.href);
    if (t === "all") url.searchParams.delete("tab");
    else url.searchParams.set("tab", t);
    window.history.replaceState(window.history.state, "", url.pathname + url.search);
  };
  const pick = (n: NotificationView) => {
    if (!n.read) void setRead([n.id], true);
    openOne(n);
  };

  return (
    <div className="mx-auto w-full max-w-3xl">
      <PageHeader
        icon="bell"
        title="Notifications"
        description="Jobs that finished or failed, posts, the Assistant's replies, pages, and accounts that need you. Kept for 90 days."
        actions={
          <Button variant="glass" size="sm" icon="check" disabled={!unread[tab]} onClick={() => void markRead(tab === "all" ? { all: true } : { kind: tab }, true)}>
            Mark {tab === "all" ? "all" : label.toLowerCase()} read
          </Button>
        }
      />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <NotificationTabs tab={tab} onTab={setTab} unread={unread} labels />
        <div role="group" aria-label="Show" className="flex rounded-control border border-line p-0.5 text-caption">
          {[
            [false, "All"],
            [true, `Unread${unread[tab] ? ` (${unread[tab]})` : ""}`],
          ].map(([v, text]) => (
            <button
              key={String(v)}
              type="button"
              aria-pressed={unreadOnly === v}
              onClick={() => setUnreadOnly(v as boolean)}
              className={cn("rounded-[calc(var(--radius-control)-2px)] px-2.5 py-1", unreadOnly === v ? "bg-white/[0.1] text-ink" : "text-ink-muted hover:text-ink")}
            >
              {text as string}
            </button>
          ))}
        </div>
      </div>
      <ul className="space-y-0.5 rounded-card border border-line bg-surface-1/60 p-1.5" aria-label={`${label} notifications`}>
        {!loaded && <li className="px-3 py-10 text-center text-body text-ink-faint">Loading…</li>}
        {loaded && items.length === 0 && <li className="px-3 py-10 text-center text-body text-ink-faint">{unreadOnly ? "Nothing unread." : "Nothing here yet."}</li>}
        {items.map((n) => (
          <NotificationRow key={n.id} n={n} onOpen={pick} onRead={(read) => void setRead([n.id], read)} />
        ))}
      </ul>
      {hasMore && (
        <div className="mt-3 flex justify-center">
          <Button
            variant="glass"
            size="sm"
            busy={loadingMore}
            onClick={async () => {
              setLoadingMore(true);
              await more();
              setLoadingMore(false);
            }}
          >
            Load more
          </Button>
        </div>
      )}
    </div>
  );
}
