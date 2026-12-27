import type { IconName } from "@/components/ui/icon";

// What the notifications menu and page need, without the database: safe to import in the browser.

/** What a notification is about; each kind has its own tab in the notifications menu. */
export const NOTIFICATION_KINDS = ["generation", "post", "chat", "page", "system"] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export type NotificationTone = "info" | "success" | "error";

export type NotificationView = {
  id: string;
  kind: NotificationKind;
  tone: NotificationTone;
  title: string;
  body: string;
  link: string | null;
  read: boolean;
  createdAt: string;
};

/** Unread counts: everything, and per kind (each tab's badge). */
export type UnreadCounts = { all: number } & Record<NotificationKind, number>;

export type NotificationPage = { items: NotificationView[]; unread: UnreadCounts; more: boolean };

/** The tabs: "all" first, then one per kind, each with its icon. */
export const NOTIFICATION_TABS: { key: "all" | NotificationKind; label: string; icon: IconName }[] = [
  { key: "all", label: "All", icon: "bell" },
  { key: "generation", label: "Generations", icon: "generate" },
  { key: "post", label: "Posts", icon: "share" },
  { key: "chat", label: "Chat", icon: "sparkles" },
  { key: "page", label: "Pages", icon: "browser" },
  { key: "system", label: "System", icon: "warning" },
];

export const KIND_ICON: Record<NotificationKind, IconName> = { generation: "generate", post: "share", chat: "sparkles", page: "browser", system: "warning" };

/** Fired on window after notifications change here (read, unread), so every list shows the same. */
export const NOTIFICATIONS_CHANGED = "gen:notifications-changed";
/** Fired on window to open a chat (its id in `detail`): a chat notification was clicked. */
export const OPEN_CHAT = "gen:open-chat";

/** "just now", "5 min ago", "3 h ago", "2 d ago", then the date. */
export function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  if (s < 7 * 86_400) return `${Math.round(s / 86_400)} d ago`;
  return new Date(iso).toLocaleDateString();
}
