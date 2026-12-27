import { and, count, desc, eq, inArray, isNull, lt } from "drizzle-orm";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { isChatViewed } from "@/lib/chat-presence";
import { NOTIFICATION_KINDS, type NotificationKind, type NotificationPage, type NotificationTone, type NotificationView, type UnreadCounts } from "@/lib/notifications-shared";

// The person's notifications (the bell in the menu): written where things happen (the worker,
// the social runner, the Assistant, page writers) and read by the menu and /notifications.
// Writing one never fails the work it's about: errors are logged and dropped.

const { notifications, generations, models, socialPosts, socialAccounts, episodes, series, agentSessions, agentMessages, threePages, webPages } = schema;

/** Kept this long; older ones are cleared now and then. */
const KEEP_DAYS = 90;

export type NewNotification = { kind: NotificationKind; tone?: NotificationTone; title: string; body?: string; link?: string | null; key?: string | null };

/** Adds a notification, or (with a key) replaces the one about the same thing and makes it unread again. */
export async function notify(userId: string, n: NewNotification): Promise<void> {
  try {
    const row = { kind: n.kind, tone: n.tone ?? "info", title: n.title.slice(0, 200), body: (n.body ?? "").slice(0, 500), link: n.link ?? null, readAt: null, createdAt: new Date() };
    if (n.key) {
      await db()
        .insert(notifications)
        .values({ userId, key: n.key, ...row })
        .onConflictDoUpdate({ target: [notifications.userId, notifications.key], set: row });
    } else {
      await db().insert(notifications).values({ userId, ...row });
    }
    if (Math.random() < 0.02) await db().delete(notifications).where(lt(notifications.createdAt, new Date(Date.now() - KEEP_DAYS * 86_400_000)));
  } catch (e) {
    console.error(`[notifications] couldn't save "${n.title}": ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Drops the notifications about something that was deleted (by their keys), so none leads to a page that's gone. */
export async function forgetNotifications(keys: string[]): Promise<void> {
  if (!keys.length) return;
  await db()
    .delete(notifications)
    .where(inArray(notifications.key, keys))
    .catch((e: unknown) => console.error(`[notifications] couldn't drop ${keys.join(", ")}: ${e instanceof Error ? e.message : String(e)}`));
}

const view = (r: typeof notifications.$inferSelect): NotificationView => ({
  id: r.id,
  kind: r.kind,
  tone: r.tone,
  title: r.title,
  body: r.body,
  link: r.link,
  read: Boolean(r.readAt),
  createdAt: r.createdAt.toISOString(),
});

export async function unreadCounts(user: User): Promise<UnreadCounts> {
  const rows = await db()
    .select({ kind: notifications.kind, n: count() })
    .from(notifications)
    .where(and(eq(notifications.userId, user.id), isNull(notifications.readAt)))
    .groupBy(notifications.kind);
  const out = { all: 0, ...Object.fromEntries(NOTIFICATION_KINDS.map((k) => [k, 0])) } as UnreadCounts;
  for (const r of rows) {
    out[r.kind] = Number(r.n);
    out.all += Number(r.n);
  }
  return out;
}

/** Newest first: `limit` of them, of one kind or all, only unread ones if asked, older than `before`. */
export async function listNotifications(user: User, opts: { kind?: NotificationKind; unread?: boolean; before?: Date; limit?: number } = {}): Promise<NotificationPage> {
  const limit = Math.min(Math.max(opts.limit ?? 10, 1), 100);
  const rows = await db()
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, user.id),
        opts.kind ? eq(notifications.kind, opts.kind) : undefined,
        opts.unread ? isNull(notifications.readAt) : undefined,
        opts.before ? lt(notifications.createdAt, opts.before) : undefined,
      ),
    )
    .orderBy(desc(notifications.createdAt))
    .limit(limit + 1);
  return { items: rows.slice(0, limit).map(view), unread: await unreadCounts(user), more: rows.length > limit };
}

/** Marks some (by id), one kind, or all of the person's notifications read or unread. */
export async function markNotifications(user: User, which: { ids?: string[]; kind?: NotificationKind; all?: boolean }, read: boolean): Promise<UnreadCounts> {
  const ids = (which.ids ?? []).filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 200);
  if (ids.length || which.kind || which.all) {
    await db()
      .update(notifications)
      .set({ readAt: read ? new Date() : null })
      .where(and(eq(notifications.userId, user.id), ids.length ? inArray(notifications.id, ids) : which.kind ? eq(notifications.kind, which.kind) : undefined));
  }
  return unreadCounts(user);
}

// ---------- What happened: each loads what it needs, so callers pass only ids ----------

const WHAT: Record<string, string> = { image: "Image", video: "Video", lipsync: "Talking clip", tts: "Audio", train: "Character training", llm: "Text" };
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const safely = (what: string, f: () => Promise<void>) => f().catch((e: unknown) => console.error(`[notifications] ${what}: ${e instanceof Error ? e.message : String(e)}`));

/** A job finished (or failed): an image, video, voice, render, export, training… */
export function notifyGeneration(id: string): Promise<void> {
  return safely("generation", async () => {
    const [g] = await db()
      .select({ userId: generations.userId, kind: generations.kind, status: generations.status, error: generations.error, inputs: generations.inputs, modelId: generations.modelId, model: models.name })
      .from(generations)
      .leftJoin(models, eq(models.id, generations.modelId))
      .where(eq(generations.id, id));
    if (!g || (g.status !== "succeeded" && g.status !== "failed")) return;
    const ok = g.status === "succeeded";
    const inputs = g.inputs as Record<string, unknown>;
    const what =
      g.modelId === "design-render" ? "Design export" : g.modelId === "studio-render" ? (inputs.carousel ? "Scene clips" : "Studio render") : (WHAT[g.kind] ?? "Job");
    const prompt = typeof inputs.prompt === "string" ? inputs.prompt.trim() : "";
    await notify(g.userId, {
      kind: "generation",
      tone: ok ? "success" : "error",
      title: `${what} ${ok ? "ready" : "failed"}`,
      body: ok ? [g.model, clip(prompt, 120)].filter(Boolean).join(" · ") : clip(g.error ?? "Unknown error", 300),
      link: `/library/${id}`,
      key: `generation:${id}`,
    });
  });
}

const PLATFORM: Record<string, string> = { instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", youtube: "YouTube", youtube_shorts: "YouTube Shorts" };

/** A post went out, failed, or needs looking at. */
export function notifyPost(postId: string, outcome: "published" | "failed" | "check", detail?: string | null): Promise<void> {
  return safely("post", async () => {
    const [p] = await db()
      .select({ platform: socialPosts.platform, url: socialPosts.url, episodeId: socialPosts.episodeId, title: episodes.title, number: episodes.number, userId: series.userId, account: socialAccounts.name })
      .from(socialPosts)
      .innerJoin(episodes, eq(episodes.id, socialPosts.episodeId))
      .innerJoin(series, eq(series.id, episodes.seriesId))
      .leftJoin(socialAccounts, eq(socialAccounts.id, socialPosts.accountId))
      .where(eq(socialPosts.id, postId));
    if (!p) return;
    const where = PLATFORM[p.platform] ?? p.platform;
    const episode = `Ep ${p.number}${p.title ? ` · ${p.title}` : ""}`;
    await notify(p.userId, {
      kind: "post",
      tone: outcome === "published" ? "success" : "error",
      title: outcome === "published" ? `Posted to ${where}` : outcome === "failed" ? `${where} post failed` : `Check your ${where} post`,
      body: [episode, p.account, outcome !== "published" && detail ? clip(detail, 240) : null].filter(Boolean).join(" · "),
      link: `/calendar/episodes/${p.episodeId}`,
      key: `post:${postId}`,
    });
  });
}

/** The Assistant finished a reply. */
export function notifyChatReply(sessionId: string): Promise<void> {
  return safely("chat", async () => {
    // The chat is open on their screen: they've just watched the reply arrive.
    if (isChatViewed(sessionId)) return;
    const [s] = await db().select().from(agentSessions).where(eq(agentSessions.id, sessionId));
    if (!s) return;
    const [m] = await db()
      .select({ content: agentMessages.content })
      .from(agentMessages)
      .where(and(eq(agentMessages.sessionId, sessionId), eq(agentMessages.role, "assistant")))
      .orderBy(desc(agentMessages.createdAt))
      .limit(1);
    const text = (m?.content ?? [])
      .map((b) => (b && typeof b === "object" && (b as { type?: unknown }).type === "text" ? String((b as { text?: unknown }).text ?? "") : ""))
      .join(" ")
      .replace(/[#*_`>[\]]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    await notify(s.userId, {
      kind: "chat",
      title: `Assistant replied${s.title && s.title !== "New chat" ? ` · ${clip(s.title, 60)}` : ""}`,
      body: clip(text || "Open the chat to see the reply.", 200),
      link: `${s.page ?? "/"}${(s.page ?? "/").includes("?") ? "&" : "?"}chat=${s.id}`,
      key: `chat:${s.id}`,
    });
  });
}

/** A 3D page or a webpage was written (or failed). */
export function notifyPage(which: "three" | "web", id: string): Promise<void> {
  return safely("page", async () => {
    const table = which === "three" ? threePages : webPages;
    const [p] = await db().select({ userId: table.userId, status: table.status, title: table.title, error: table.error }).from(table).where(eq(table.id, id));
    if (!p || (p.status !== "ready" && p.status !== "failed")) return;
    const ok = p.status === "ready";
    const what = which === "three" ? "3D page" : "Webpage";
    await notify(p.userId, {
      kind: "page",
      tone: ok ? "success" : "error",
      title: `${what} ${ok ? "ready" : "failed"}`,
      body: ok ? (p.title ?? "") : clip(p.error ?? "Unknown error", 300),
      link: which === "three" ? `/3d/${id}` : `/pages/${id}`,
      key: `${which}:${id}`,
    });
  });
}

/** A posting account's sign-in ended: it has to be connected again. */
export function notifyReconnect(accountId: string): Promise<void> {
  return safely("reconnect", async () => {
    const [a] = await db().select({ userId: socialAccounts.userId, name: socialAccounts.name, platform: socialAccounts.platform }).from(socialAccounts).where(eq(socialAccounts.id, accountId));
    if (!a) return;
    await notify(a.userId, {
      kind: "system",
      tone: "error",
      title: `Connect ${PLATFORM[a.platform] ?? a.platform} again`,
      body: `${a.name}'s sign-in ended, so posts to it can't go out. Connect it again in Settings.`,
      link: "/keys?tab=accounts",
      key: `reconnect:${accountId}`,
    });
  });
}
