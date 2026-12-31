import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { authOf, type SocialAccount } from "./accounts";
import { linkedinPostId, readLinkedInExport } from "./linkedin-export";
import { igFollowers, igFollows, igPosts, igPostStats, igTotals, MetaError, NoAnswer, type Auth, type IgPost } from "./meta";
import { addDays, followerLine, latest, total } from "./numbers";
import { accountPlatform, SOCIAL, type AccountPlatform, type DayMetrics, type PostMetrics, type SocialPlatform } from "./shared";
import { accountDays, accountVideos } from "./tiktok";
import { channelDays, channelVideos, videoUrl } from "./youtube";

// Analytics: Instagram's, YouTube's and TikTok's numbers, fetched daily by the worker, and LinkedIn's, from the file it exports.
// Both are kept here, because Instagram drops most of its own after 90 days.

const { socialAccounts, socialDays, socialPostStats, socialPosts, episodes } = schema;

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
/** How far back the first fetch goes, and how many posts are kept up to date. */
const FIRST_DAYS = 30;
const POSTS = 50;
/** Instagram's numbers can be two days late, so the days just past are fetched again. */
const LATE_DAYS = 2;
/** The longest stretch asked for in one go. */
const REACH_DAYS = 28;
const LINKEDIN_ACCOUNT = "me";

const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const sum = (...v: (number | undefined)[]) => (v.every((x) => x === undefined) ? undefined : v.reduce<number>((n, x) => n + (x ?? 0), 0));
const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

type Owner = { userId: string; platform: AccountPlatform; account: string };
type PostRow = { remoteId: string; url: string | null; title: string; kind: string; postedAt: Date; metrics: PostMetrics };

async function save(o: Owner, days: { day: string; metrics: DayMetrics }[], posts: PostRow[]) {
  await db().transaction(async (tx) => {
    if (days.length) {
      await tx
        .insert(socialDays)
        .values(days.map((d) => ({ ...o, day: d.day, metrics: clean(d.metrics) })))
        // Merged, so a number this fetch didn't bring stays.
        .onConflictDoUpdate({ target: [socialDays.userId, socialDays.platform, socialDays.account, socialDays.day], set: { metrics: sql`${socialDays.metrics} || excluded.metrics`, updatedAt: new Date() } });
    }
    if (posts.length) {
      await tx
        .insert(socialPostStats)
        .values(posts.map((p) => ({ ...o, ...p, metrics: clean(p.metrics) })))
        .onConflictDoUpdate({
          target: [socialPostStats.userId, socialPostStats.platform, socialPostStats.account, socialPostStats.remoteId],
          set: { url: sql`excluded.url`, title: sql`excluded.title`, kind: sql`excluded.kind`, metrics: sql`${socialPostStats.metrics} || excluded.metrics`, updatedAt: new Date() },
        });
    }
  });
}

/** Saves what's in LinkedIn's export. The same days and posts again replace the earlier numbers. */
export async function importLinkedIn(userId: string, file: Uint8Array): Promise<{ days: number; from: string; to: string; posts: number }> {
  const { days, posts } = readLinkedInExport(file);
  await save({ userId, platform: "linkedin", account: LINKEDIN_ACCOUNT }, days, posts);
  return { days: days.length, from: days[0].day, to: days[days.length - 1].day, posts: posts.length };
}

const REEL = ["views", "reach", "likes", "comments", "saved", "shares", "total_interactions", "ig_reels_avg_watch_time"];
const FEED = REEL.slice(0, -1);

async function postRow(auth: Auth, p: IgPost): Promise<PostRow> {
  let s: Record<string, number | undefined> = {};
  try {
    s = await igPostStats(auth, p.id, p.kind === "Reel" ? REEL : FEED);
  } catch (e) {
    // One post Instagram has no numbers for (too old, or from before the account was professional) doesn't stop the rest.
    if (!(e instanceof MetaError) || e.badToken || e.passing || noPermission(e)) throw e;
  }
  const watch = s.ig_reels_avg_watch_time;
  return {
    remoteId: p.id,
    url: p.url,
    title: p.caption.split("\n")[0].slice(0, 200),
    kind: p.kind,
    postedAt: p.at,
    metrics: {
      views: s.views,
      reached: s.reach,
      interactions: s.total_interactions,
      likes: s.likes ?? p.likes,
      comments: s.comments ?? p.comments,
      shares: s.shares,
      saves: s.saved,
      // In milliseconds.
      avgWatchS: watch === undefined ? undefined : Math.round(watch / 100) / 10,
    },
  };
}

export const noPermission = (e: MetaError) => e.code === 10 || (e.code !== null && e.code >= 200 && e.code < 300);

/**
 * How many of these days, ending with the last, Instagram's answer for all of them together covers. Over several days it
 * leaves out the ones from before the account became professional, without saying so, though it gives each one on its own.
 * So this finds the latest days whose views add up to `together`.
 */
export function coveredDays(views: (number | undefined)[], together: number | undefined): number {
  const all = sum(...views) ?? 0;
  // The newest numbers still move between two questions, so nearly all counts as all.
  if (together === undefined || together >= all * 0.98) return views.length;
  let best = { days: views.length, off: all - together };
  for (let days = 1, n = 0; days < views.length; days++) {
    n += views[views.length - days] ?? 0;
    const off = Math.abs(n - together);
    if (off < best.off) best = { days, off };
  }
  return best.days;
}

export async function fetchInstagram(a: SocialAccount, now = new Date()): Promise<void> {
  const auth = await authOf(a);
  const owner: Owner = { userId: a.userId, platform: "instagram", account: a.remoteId };
  const today = new Date(`${dayOf(now)}T00:00:00Z`).getTime();
  const [known] = await db().select({ day: socialDays.day }).from(socialDays).where(and(eq(socialDays.userId, a.userId), eq(socialDays.platform, "instagram"), eq(socialDays.account, a.remoteId), sql`${socialDays.metrics} ? 'newFollowers'`)).limit(1);
  // Everything again when who followed was never fetched.
  const missed = a.statsAt && known ? Math.floor((today - a.statsAt.getTime()) / DAY) + 1 : FIRST_DAYS;
  const back = Math.min(FIRST_DAYS, missed + LATE_DAYS);
  const days: { day: string; metrics: DayMetrics }[] = [];
  for (let i = back - 1; i >= 0; i--) {
    const from = new Date(today - i * DAY);
    const to = new Date(Math.min(from.getTime() + DAY, now.getTime()));
    const t = await igTotals(auth, a.remoteId, ["views", "total_interactions", "profile_views", "website_clicks"], from, to);
    const f = await igFollows(auth, a.remoteId, from, to);
    days.push({ day: dayOf(from), metrics: { views: t.views, interactions: t.total_interactions, profileViews: t.profile_views, linkTaps: t.website_clicks, newFollowers: f.came, lostFollowers: f.left } });
  }
  const span = Array.from({ length: REACH_DAYS }, (_, i) => dayOf(new Date(today - (REACH_DAYS - 1 - i) * DAY)));
  const together = await igTotals(auth, a.remoteId, ["reach", "views"], new Date(`${span[0]}T00:00:00Z`), now);
  const last = days[days.length - 1].metrics;
  last.followers = await igFollowers(auth, a.remoteId);
  if (together.reach !== undefined) {
    const kept = await db().select().from(socialDays).where(and(eq(socialDays.userId, a.userId), eq(socialDays.platform, "instagram"), eq(socialDays.account, a.remoteId), gte(socialDays.day, span[0])));
    const views = new Map([...kept, ...days].map((d) => [d.day, d.metrics.views]));
    Object.assign(last, { reached: together.reach, reachedDays: coveredDays(span.map((d) => views.get(d)), together.views) });
  }
  await save(owner, days, []);
  const posts: PostRow[] = [];
  for (const p of await igPosts(auth, a.remoteId, POSTS)) posts.push(await postRow(auth, p));
  await save(owner, [], posts);
}

/** The last 90 days each time: it's one call, and YouTube still changes recent days. */
export async function fetchYouTube(a: SocialAccount, now = new Date()): Promise<void> {
  const auth = await authOf(a);
  const today = dayOf(now);
  const days = await channelDays(auth, dayOf(new Date(now.getTime() - 89 * DAY)), today);
  const { subscribers, videos } = await channelVideos(auth, a.remoteId, today);
  // The report by day runs some days late. The videos' own counters don't, so the newest views come from there.
  const lateViews = videos.reduce((n, v) => n + v.late, 0);
  days.push({ day: today, metrics: { ...(days.at(-1)?.day === today ? days.pop()!.metrics : {}), followers: subscribers, lateViews } });
  await save(
    { userId: a.userId, platform: "youtube", account: a.remoteId },
    days,
    videos.map(({ id, title, at, views, likes, comments, shares, avgWatchS }) => ({ remoteId: id, url: videoUrl(id, false), title, kind: "Video", postedAt: at, metrics: { views, likes, comments, shares, avgWatchS } })),
  );
}

/** TikTok's days come up to two days late, and it keeps 60: all of them are asked for each time, in one call. */
export async function fetchTikTok(a: SocialAccount, now = new Date()): Promise<void> {
  const auth = await authOf(a);
  const today = dayOf(now);
  const { followers, days } = await accountDays(auth, a.remoteId, addDays(today, -59), addDays(today, -1));
  const videos = await accountVideos(auth, a.remoteId, POSTS);
  await save(
    { userId: a.userId, platform: "tiktok", account: a.remoteId },
    [...days.filter((d) => d.day !== today), { day: today, metrics: { followers } }],
    videos.map(({ id, url, title, at, metrics }) => ({ remoteId: id, url, title, kind: "Video", postedAt: at, metrics })),
  );
}

const FETCH = { instagram: fetchInstagram, youtube: fetchYouTube, tiktok: fetchTikTok };
type Fetched = keyof typeof FETCH;
const isFetched = (p: AccountPlatform): p is Fetched => p in FETCH;

/** Fetches the next account that is due. False when none is. */
export async function fetchNext(): Promise<boolean> {
  const due = db()
    .select({ id: socialAccounts.id })
    .from(socialAccounts)
    .where(and(inArray(socialAccounts.platform, Object.keys(FETCH) as Fetched[]), eq(socialAccounts.needsReconnect, false), lte(socialAccounts.statsNextAt, sql`now()`)))
    .orderBy(socialAccounts.statsNextAt)
    .limit(1)
    .for("update", { skipLocked: true });
  // Taken for an hour, which is also when it's tried again if it fails.
  const [a] = await db().update(socialAccounts).set({ statsNextAt: new Date(Date.now() + HOUR) }).where(inArray(socialAccounts.id, due)).returning();
  if (!a || !isFetched(a.platform)) return false;
  // Only while it's the same sign-in: one made meanwhile has already asked for a new fetch. (Postgres keeps finer times than JavaScript.)
  const set = (v: Partial<typeof socialAccounts.$inferInsert>) => db().update(socialAccounts).set(v).where(and(eq(socialAccounts.id, a.id), sql`date_trunc('milliseconds', ${socialAccounts.tokenAt}) = ${a.tokenAt.toISOString()}::timestamptz`));
  try {
    await FETCH[a.platform](a);
    await set({ statsAt: new Date(), statsError: null, statsNextAt: new Date(Date.now() + DAY) });
  } catch (e) {
    const meta = e instanceof MetaError ? e : null;
    const refused = a.platform === "instagram" && meta && noPermission(meta);
    const error = refused ? "Instagram hasn't allowed Gen to read insights" : e instanceof NoAnswer ? `${SOCIAL[a.platform].label} didn't answer` : meta ? meta.message.slice(0, 300) : "That failed on the server";
    await set({ statsError: error, ...(meta?.badToken ? { needsReconnect: true } : {}), ...(refused ? { statsNextAt: new Date(Date.now() + DAY) } : {}) });
    console.error(`[social] analytics of account ${a.id} failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  return true;
}

/** Worker: its own loop, so a long fetch never holds up a post that is due. */
export function startStats(): () => Promise<void> {
  let stop = false;
  let timer: NodeJS.Timeout | undefined;
  let current: Promise<void> = Promise.resolve();
  const tick = async () => {
    try {
      while (!stop && (await fetchNext()));
    } catch (e) {
      console.error(`[social] analytics: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!stop) timer = setTimeout(run, 60_000);
  };
  const run = () => void (current = tick());
  run();
  return async () => {
    stop = true;
    clearTimeout(timer);
    // A fetch only reads, so shutting down doesn't wait long for it.
    await Promise.race([current, new Promise((r) => setTimeout(r, 5000))]);
  };
}

export type StatsPost = PostRow & { platform: AccountPlatform; episode: { id: string; title: string } | null };
export type AccountStats = {
  platform: AccountPlatform;
  account: string;
  name: string;
  updatedAt: Date | null;
  days: { day: string; metrics: DayMetrics }[];
  posts: StatsPost[];
  error: string | null;
};

/** Everything the Analytics page shows, for the last `range` days. */
export async function analytics(userId: string, range: number): Promise<AccountStats[]> {
  const from = dayOf(new Date(Date.now() - (range - 1) * DAY));
  const [accounts, days, posts, sent] = await Promise.all([
    db().select().from(socialAccounts).where(eq(socialAccounts.userId, userId)).orderBy(socialAccounts.createdAt),
    db().select().from(socialDays).where(and(eq(socialDays.userId, userId), gte(socialDays.day, from))).orderBy(socialDays.day),
    db().select().from(socialPostStats).where(eq(socialPostStats.userId, userId)).orderBy(desc(socialPostStats.postedAt)),
    db()
      .select({ remoteId: socialPosts.remoteId, platform: socialPosts.platform, id: episodes.id, title: episodes.title })
      .from(socialPosts)
      .innerJoin(episodes, eq(episodes.id, socialPosts.episodeId))
      .innerJoin(socialAccounts, eq(socialAccounts.id, socialPosts.accountId))
      .where(eq(socialAccounts.userId, userId)),
  ]);
  const episodeOf = new Map(sent.map((x) => [`${accountPlatform(x.platform)}:${statsId(x.platform, x.remoteId)}`, { id: x.id, title: x.title }]));
  const keys = new Map<string, { platform: AccountPlatform; account: string }>();
  for (const a of accounts) if (isFetched(a.platform)) keys.set(`${a.platform}:${a.remoteId}`, { platform: a.platform, account: a.remoteId });
  for (const r of [...days, ...posts]) keys.set(`${r.platform}:${r.account}`, { platform: r.platform, account: r.account });
  keys.delete(`linkedin:${LINKEDIN_ACCOUNT}`);
  keys.set("linkedin", { platform: "linkedin", account: LINKEDIN_ACCOUNT });
  return [...keys.values()].map(({ platform, account }) => {
    const mine = accounts.find((a) => a.platform === platform && (platform === "linkedin" || a.remoteId === account));
    const own = <T extends { platform: string; account: string }>(rows: T[]) => rows.filter((r) => r.platform === platform && r.account === account);
    const d = own(days);
    const p = own(posts);
    const at = Math.max(0, ...[...d, ...p].map((r) => r.updatedAt.getTime()));
    return {
      platform,
      account,
      name: mine?.name ?? "",
      updatedAt: at ? new Date(at) : null,
      days: d.map(({ day, metrics }) => ({ day, metrics })),
      posts: p.map((r) => ({
        platform,
        remoteId: r.remoteId,
        url: r.url,
        title: r.title,
        kind: r.kind,
        postedAt: r.postedAt,
        // LinkedIn's file, YouTube and TikTok have no total, only its parts.
        metrics: { ...r.metrics, interactions: r.metrics.interactions ?? sum(r.metrics.likes, r.metrics.comments, r.metrics.shares, r.metrics.saves) },
        episode: episodeOf.get(`${platform}:${r.remoteId}`) ?? null,
      })),
      error: mine?.needsReconnect && platform !== "linkedin" ? `The ${SOCIAL[platform].label} sign-in ended` : (mine?.statsError ?? null),
    };
  });
}

/** The same numbers for the assistant, with what it has to know to read them right. */
export async function analyticsForAgent(userId: string, range: number, platform?: string) {
  const to = dayOf(new Date());
  const accounts = (await analytics(userId, range)).filter((a) => !platform || a.platform === platform);
  return {
    from: addDays(to, 1 - range),
    to,
    timezone: "UTC",
    link: "/analytics",
    accounts: accounts.map((a) => {
      const line = [...followerLine(a.days)].reverse();
      const reach = latest(a.days, "reached");
      return clean({
        platform: a.platform,
        account: a.name || undefined,
        problem: a.error ?? undefined,
        updatedAt: a.updatedAt?.toISOString() ?? "never: no numbers yet",
        totals: clean({ views: total(a.days, "views"), interactions: total(a.days, "interactions"), profileVisits: total(a.days, "profileViews"), linkTaps: total(a.days, "linkTaps"), watchMinutes: total(a.days, "watchMin") }),
        viewsNotSplitByDayYet: latest(a.days, "lateViews")?.lateViews || undefined,
        peopleReached: reach && { people: reach.reached, inTheLatestDays: reach.reachedDays },
        followers: line.length ? { now: line[line.length - 1][1], change: line[line.length - 1][1] - line[0][1], since: line[0][0] } : undefined,
        daysWithNumbers: a.days.filter((d) => d.metrics.views !== undefined).length,
        days: a.days.flatMap(({ day, metrics: m }) => {
          const row = Object.entries({ views: m.views, interactions: m.interactions, profileVisits: m.profileViews, linkTaps: m.linkTaps, watchMinutes: m.watchMin, newFollowers: m.newFollowers, lostFollowers: m.lostFollowers }).filter(([, v]) => v);
          return row.length ? [{ day, ...Object.fromEntries(row) }] : [];
        }),
        posts: a.posts.map((p) => clean({ title: p.episode?.title || p.title || undefined, kind: p.kind, postedAt: p.postedAt.toISOString(), url: p.url ?? undefined, episodeId: p.episode?.id, ...p.metrics })),
      });
    }),
    howToRead: [
      "days leaves out numbers that are zero, and days with nothing but zeros. daysWithNumbers says how many days of the period Gen has; the rest are unknown, not zero.",
      "posts are the latest ones kept (up to 50 fetched at a time), with their numbers since they went out, not for the period.",
      "Instagram: a day can still change for two days. Posts from before the account became professional have only likes and comments.",
      "YouTube: days come a few days late. viewsNotSplitByDayYet are the newest views, already in totals.views; the other numbers lack those days.",
      "TikTok: days come one or two days late. Profile visits are given only for registered business accounts.",
      "LinkedIn: views are impressions, only as fresh as the last file imported, and it doesn't say who stopped following.",
      "A view isn't counted the same way on each platform, so don't add them up or rank platforms by them alone.",
    ],
  };
}

/** How a post Gen sent is filed among the stats. */
export const statsId = (platform: SocialPlatform, remoteId: string | null) => (platform === "linkedin" && remoteId ? linkedinPostId(remoteId) : remoteId);

/** The numbers of posts Gen sent, by platform and the id it got back. */
export async function statsOf(userId: string, sent: { platform: SocialPlatform; remoteId: string | null }[]): Promise<Map<SocialPlatform, PostMetrics>> {
  const ids = sent.flatMap((p) => statsId(p.platform, p.remoteId) ?? []);
  if (!ids.length) return new Map();
  const rows = await db().select().from(socialPostStats).where(and(eq(socialPostStats.userId, userId), inArray(socialPostStats.remoteId, ids)));
  return new Map(sent.flatMap((p) => rows.filter((r) => r.platform === accountPlatform(p.platform) && r.remoteId === statsId(p.platform, p.remoteId)).map((r) => [p.platform, r.metrics] as const)));
}
