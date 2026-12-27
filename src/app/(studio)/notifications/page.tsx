import { requireUser } from "@/lib/auth";
import { NOTIFICATION_KINDS } from "@/lib/notifications-shared";
import { NotificationsView } from "./notifications-view";

// Every notification, newest first: a tab per kind, unread only or all, read/unread switches.
export default async function NotificationsPage({ searchParams }: PageProps<"/notifications">) {
  await requireUser();
  const tab = (await searchParams).tab;
  const first = typeof tab === "string" && (NOTIFICATION_KINDS as readonly string[]).includes(tab) ? (tab as (typeof NOTIFICATION_KINDS)[number]) : "all";
  return <NotificationsView initialTab={first} />;
}
