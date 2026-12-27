import "server-only";
import { and, asc, desc, eq, inArray, isNull, lte, max, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import {
  AB_KINDS,
  AB_PLATFORMS,
  abOutcome,
  DEFAULT_READ_HOURS,
  fillMissing,
  metricOf,
  metricsFor,
  type AbKind,
  type AbOutcome,
  type AbPlatform,
  type AbSide,
  type AbSnapshot,
  type Better,
} from "@/lib/ab-tests-shared";
import { InputError } from "@/lib/generations";
import { appFor, authOf } from "@/lib/social/accounts";
import { hasAnalytics, LINKEDIN_METRICS, linkedinPostNumbers, NoAnalytics } from "@/lib/social/linkedin";
import { linkedinPostId } from "@/lib/social/linkedin-export";
import { igValue } from "@/lib/social/ig-values";
import { igPostStatsEach, MetaError } from "@/lib/social/meta";

// A/B tests (see lib/ab-tests-shared.ts for the rules). The worker watches each pair: when a side's post
// is out, it notes when that side is due; at the read age it takes a snapshot of the side's numbers,
// once, and never writes over it. A number it can't get stays missing (null), and the person can type
// it in on the test's page, marked as entered by hand.

const { abTests, abPairs, abResults, episodes, series, socialPosts, socialAccounts, socialPostStats } = schema;

const HOUR = 60 * 60_000;
/** Fetching is tried again this often, and given up (the numbers left missing) this long after the read age. */
const RETRY_MS = 30 * 60_000;
const GIVE_UP_MS: Record<AbPlatform, number> = { instagram: 24 * HOUR, linkedin: 7 * 24 * HOUR };

export type AbResultView = {
  side: AbSide;
  url: string | null;
  postedAt: string | null;
  dueAt: string | null;
  takenAt: string | null;
  ageHours: number | null;
  metrics: AbSnapshot | null;
  manual: string[];
  error: string | null;
};
export type AbPairView = {
  id: string;
  position: number;
  a: { episodeId: string | null; title: string; publishOn: string | null };
  b: { episodeId: string | null; title: string; publishOn: string | null };
  results: Partial<Record<AbSide, AbResultView>>;
};
export type AbTestView = {
  id: string;
  number: number;
  name: string;
  question: string;
  platform: AbPlatform;
  kind: AbKind;
  aLabel: string;
  bLabel: string;
  metric: string;
  better: Better;
  readAfterHours: number;
  locked: boolean;
  createdAt: string;
  pairs: AbPairView[];
  outcome: AbOutcome;
};

const iso = (d: Date | null) => (d ? d.toISOString() : null);

const pairInput = z.object({ episodeA: z.string().uuid(), episodeB: z.string().uuid().optional() });
const createInput = z.object({
  name: z.string().trim().min(1, "Give the test a name").max(120),
  question: z.string().trim().max(500).default(""),
  platform: z.enum(AB_PLATFORMS),
  kind: z.enum(AB_KINDS),
  aLabel: z.string().trim().min(1, "Say what A is").max(200),
  bLabel: z.string().trim().min(1, "Say what B is").max(200),
  metric: z.string(),
  better: z.enum(["higher", "lower"]).optional(),
  readAfterHours: z.number().int().min(1).max(24 * 90).optional(),
  pairs: z.array(pairInput).max(40).default([]),
});
const updateInput = createInput.partial().omit({ platform: true, kind: true });

/** The person's episodes among `ids` (through their series). */
async function ownEpisodes(user: User, ids: string[]): Promise<Map<string, { id: string; title: string; number: number; publishOn: string | null }>> {
  if (!ids.length) return new Map();
  const rows = await db()
    .select({ id: episodes.id, title: episodes.title, number: episodes.number, publishOn: episodes.publishOn })
    .from(episodes)
    .innerJoin(series, eq(series.id, episodes.seriesId))
    .where(and(inArray(episodes.id, ids), eq(series.userId, user.id)));
  return new Map(rows.map((r) => [r.id, r]));
}

function checkMetric(platform: AbPlatform, metric: string): void {
  if (!metricsFor(platform).some((m) => m.key === metric)) throw new InputError(`“${metric}” isn't a number ${platform === "instagram" ? "Instagram" : "LinkedIn"} tests can be decided on`);
}

/** The pairs as given, checked: the person's episodes; in a trial both sides are the same episode. */
async function checkedPairs(user: User, kind: AbKind, pairs: z.infer<typeof pairInput>[]) {
  const out = pairs.map((p) => ({ episodeA: p.episodeA, episodeB: kind === "trial" ? p.episodeA : (p.episodeB ?? "") }));
  for (const [i, p] of out.entries()) {
    if (!p.episodeB) throw new InputError(`Pair ${i + 1}: pick the episode that gets B`);
    if (kind === "pairs" && p.episodeA === p.episodeB) throw new InputError(`Pair ${i + 1}: A and B need different episodes (a test of two versions of one episode is a trial)`);
  }
  const mine = await ownEpisodes(user, [...new Set(out.flatMap((p) => [p.episodeA, p.episodeB]))]);
  for (const [i, p] of out.entries()) if (!mine.has(p.episodeA) || !mine.has(p.episodeB)) throw new InputError(`Pair ${i + 1}: that episode isn't in your calendar`);
  return out;
}

export async function createTest(user: User, raw: unknown): Promise<AbTestView> {
  const parsed = createInput.safeParse(raw ?? {});
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid test");
  const t = parsed.data;
  checkMetric(t.platform, t.metric);
  if (t.kind === "trial" && t.platform !== "instagram") throw new InputError("Trials (two versions of one episode) are Instagram trial reels; on LinkedIn, test with matched pairs");
  const pairs = await checkedPairs(user, t.kind, t.pairs);
  const id = await db().transaction(async (tx) => {
    const [{ n }] = await tx.select({ n: max(abTests.number) }).from(abTests).where(eq(abTests.userId, user.id));
    const [row] = await tx
      .insert(abTests)
      .values({
        userId: user.id,
        number: (n ?? 0) + 1,
        name: t.name,
        question: t.question,
        platform: t.platform,
        kind: t.kind,
        aLabel: t.aLabel,
        bLabel: t.bLabel,
        metric: t.metric,
        better: t.better ?? metricOf(t.metric)!.better,
        readAfterHours: t.readAfterHours ?? DEFAULT_READ_HOURS[t.kind],
      })
      .returning({ id: abTests.id });
    if (pairs.length) await tx.insert(abPairs).values(pairs.map((p, i) => ({ testId: row.id, position: i + 1, ...p })));
    return row.id;
  });
  return (await getTest(user, id))!;
}

/** Changes a test. The metric, its direction and the read age are fixed once the first post is out. */
export async function updateTest(user: User, id: string, raw: unknown): Promise<AbTestView> {
  const row = await ownTest(user, id);
  const parsed = updateInput.safeParse(raw ?? {});
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid change");
  const t = parsed.data;
  const decides = t.metric !== undefined || t.better !== undefined || t.readAfterHours !== undefined;
  if (decides && row.lockedAt && (t.metric !== undefined && t.metric !== row.metric || t.better !== undefined && t.better !== row.better || t.readAfterHours !== undefined && t.readAfterHours !== row.readAfterHours))
    throw new InputError("The deciding number can't change once the test's first post is out");
  if (t.metric !== undefined) checkMetric(row.platform, t.metric);
  const pairs = t.pairs ? await checkedPairs(user, row.kind, t.pairs) : null;
  await db().transaction(async (tx) => {
    await tx
      .update(abTests)
      .set({
        ...(t.name !== undefined ? { name: t.name } : {}),
        ...(t.question !== undefined ? { question: t.question } : {}),
        ...(t.aLabel !== undefined ? { aLabel: t.aLabel } : {}),
        ...(t.bLabel !== undefined ? { bLabel: t.bLabel } : {}),
        ...(t.metric !== undefined ? { metric: t.metric, better: t.better ?? metricOf(t.metric)!.better } : t.better !== undefined ? { better: t.better } : {}),
        ...(t.readAfterHours !== undefined ? { readAfterHours: t.readAfterHours } : {}),
        updatedAt: new Date(),
      })
      .where(eq(abTests.id, row.id));
    if (pairs) {
      // Pairs already being read keep their place and their results; the rest are replaced.
      const old = await tx.select().from(abPairs).where(eq(abPairs.testId, row.id));
      const read = new Set((await tx.select({ id: abResults.pairId }).from(abResults).where(inArray(abResults.pairId, old.length ? old.map((p) => p.id) : [row.id]))).map((r) => r.id));
      const kept = old.filter((p) => read.has(p.id));
      const keyOf = (p: { episodeA: string | null; episodeB: string | null }) => `${p.episodeA}|${p.episodeB}`;
      for (const p of kept) if (!pairs.some((x) => keyOf(x) === keyOf(p))) throw new InputError("A pair that's already being read can't be taken out of the test");
      const gone = old.filter((p) => !read.has(p.id)).map((p) => p.id);
      if (gone.length) await tx.delete(abPairs).where(inArray(abPairs.id, gone));
      let position = Math.max(0, ...kept.map((p) => p.position));
      const fresh = pairs.filter((x) => !kept.some((p) => keyOf(p) === keyOf(x)));
      if (fresh.length) await tx.insert(abPairs).values(fresh.map((p) => ({ testId: row.id, position: ++position, ...p })));
    }
  });
  return (await getTest(user, row.id))!;
}

export async function deleteTest(user: User, id: string): Promise<void> {
  const row = await ownTest(user, id);
  await db().delete(abTests).where(eq(abTests.id, row.id));
}

async function ownTest(user: User, id: string) {
  if (!z.string().uuid().safeParse(id).success) throw new InputError("Test not found");
  const [row] = await db().select().from(abTests).where(and(eq(abTests.id, id), eq(abTests.userId, user.id)));
  if (!row) throw new InputError("Test not found");
  return row;
}

/** The person's tests with their pairs, results and outcome, newest first (or just these). */
export async function listTests(user: User, only?: string[]): Promise<AbTestView[]> {
  const tests = await db()
    .select()
    .from(abTests)
    .where(and(eq(abTests.userId, user.id), only ? inArray(abTests.id, only.length ? only : [user.id]) : undefined))
    .orderBy(desc(abTests.number));
  if (!tests.length) return [];
  const pairs = await db().select().from(abPairs).where(inArray(abPairs.testId, tests.map((t) => t.id))).orderBy(asc(abPairs.position));
  const results = pairs.length ? await db().select().from(abResults).where(inArray(abResults.pairId, pairs.map((p) => p.id))) : [];
  const eps = await ownEpisodes(user, [...new Set(pairs.flatMap((p) => [p.episodeA, p.episodeB]).filter((x): x is string => Boolean(x)))]);
  const ep = (id: string | null) => {
    const e = id ? eps.get(id) : undefined;
    return { episodeId: e?.id ?? null, title: e ? e.title || `Episode ${e.number}` : "(episode deleted)", publishOn: e?.publishOn ?? null };
  };
  return tests.map((t) => {
    const mine = pairs.filter((p) => p.testId === t.id);
    const pairViews: AbPairView[] = mine.map((p) => {
      const rs = results.filter((r) => r.pairId === p.id);
      const view = (side: AbSide): AbResultView | undefined => {
        const r = rs.find((x) => x.side === side);
        return r
          ? { side, url: r.url, postedAt: iso(r.postedAt), dueAt: iso(r.dueAt), takenAt: iso(r.takenAt), ageHours: r.ageHours, metrics: r.metrics, manual: r.manual, error: r.error }
          : undefined;
      };
      return { id: p.id, position: p.position, a: ep(p.episodeA), b: ep(p.episodeB), results: { ...(view("A") ? { A: view("A") } : {}), ...(view("B") ? { B: view("B") } : {}) } };
    });
    // A side counts once its snapshot is taken.
    const outcome = abOutcome(
      pairViews.map((p) => ({ a: p.results.A?.takenAt ? p.results.A.metrics : null, b: p.results.B?.takenAt ? p.results.B.metrics : null })),
      { kind: t.kind, metric: t.metric, better: t.better },
    );
    return {
      id: t.id,
      number: t.number,
      name: t.name,
      question: t.question,
      platform: t.platform,
      kind: t.kind,
      aLabel: t.aLabel,
      bLabel: t.bLabel,
      metric: t.metric,
      better: t.better,
      readAfterHours: t.readAfterHours,
      locked: Boolean(t.lockedAt),
      createdAt: t.createdAt.toISOString(),
      pairs: pairViews,
      outcome,
    };
  });
}

export async function getTest(user: User, id: string): Promise<AbTestView | null> {
  if (!z.string().uuid().safeParse(id).success) return null;
  return (await listTests(user, [id]))[0] ?? null;
}

const enterInput = z.object({
  pairId: z.string().uuid(),
  side: z.enum(["A", "B"]),
  values: z.record(z.string(), z.number().min(0).max(1e12).nullable()),
});

/**
 * Numbers typed in for one side. Only missing ones can be filled (a fetched number is never written
 * over); each is marked as entered by hand. A side whose post didn't go out from Gen gets its numbers
 * this way too.
 */
export async function enterResult(user: User, testId: string, raw: unknown): Promise<AbTestView> {
  const t = await ownTest(user, testId);
  const parsed = enterInput.safeParse(raw ?? {});
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid numbers");
  const { pairId, side, values } = parsed.data;
  const [pair] = await db().select().from(abPairs).where(and(eq(abPairs.id, pairId), eq(abPairs.testId, t.id)));
  if (!pair) throw new InputError("That pair isn't in this test");
  const known = new Set(metricsFor(t.platform).map((m) => m.key));
  for (const k of Object.keys(values)) if (!known.has(k)) throw new InputError(`“${k}” isn't one of this test's numbers`);
  const [r] = await db().select().from(abResults).where(and(eq(abResults.pairId, pairId), eq(abResults.side, side)));
  if (r && !r.takenAt && r.dueAt && r.dueAt.getTime() > Date.now()) throw new InputError("This side isn't due yet: Gen reads it at its read age");
  const f = fillMissing(r?.metrics ?? null, values, [...known], r?.manual ?? []);
  if (f.refused.length) throw new InputError(`${f.refused.map((k) => metricOf(k)?.label ?? k).join(", ")} ${f.refused.length === 1 ? "was" : "were"} already read; numbers read at the read age aren't changed`);
  if (!f.filled.length) return (await getTest(user, t.id))!;
  const { metrics, manual } = f;
  const now = new Date();
  await db()
    .insert(abResults)
    .values({ pairId, side, metrics, manual, takenAt: now, nextAt: null, updatedAt: now })
    .onConflictDoUpdate({ target: [abResults.pairId, abResults.side], set: { metrics, manual, takenAt: sql`coalesce(${abResults.takenAt}, now())`, nextAt: null, updatedAt: now } });
  return (await getTest(user, t.id))!;
}

/** Badges for the calendar: "Test 1 · A" on each episode in a test. */
export async function testBadges(user: User): Promise<Record<string, { test: number; side: AbSide; testId: string }[]>> {
  const rows = await db()
    .select({ testId: abTests.id, number: abTests.number, kind: abTests.kind, a: abPairs.episodeA, b: abPairs.episodeB })
    .from(abPairs)
    .innerJoin(abTests, eq(abTests.id, abPairs.testId))
    .where(eq(abTests.userId, user.id));
  const out: Record<string, { test: number; side: AbSide; testId: string }[]> = {};
  const add = (ep: string | null, side: AbSide, r: (typeof rows)[number]) => {
    if (!ep) return;
    const list = (out[ep] ??= []);
    if (!list.some((x) => x.test === r.number && x.side === side)) list.push({ test: r.number, side, testId: r.testId });
  };
  for (const r of rows) {
    add(r.a, "A", r);
    add(r.b, "B", r);
  }
  return out;
}

// ---------- The worker ----------

/** The published post a side is read from: its episode's post on the test's platform, or in a trial that version's. */
async function sidePost(episodeId: string, platform: AbPlatform, variant: "" | "A" | "B") {
  const [p] = await db()
    .select()
    .from(socialPosts)
    .where(and(eq(socialPosts.episodeId, episodeId), eq(socialPosts.platform, platform), eq(socialPosts.variant, variant), eq(socialPosts.status, "published")));
  return p ?? null;
}

/** Notes each side whose post has gone out (and fixes the test's metric from then on). */
async function discover(): Promise<number> {
  const open = await db()
    .select({ pair: abPairs, test: abTests })
    .from(abPairs)
    .innerJoin(abTests, eq(abTests.id, abPairs.testId))
    .where(sql`(select count(*) from ${abResults} where ${abResults.pairId} = ${abPairs.id}) < 2`);
  let found = 0;
  for (const { pair, test } of open) {
    for (const side of ["A", "B"] as const) {
      const ep = side === "A" ? pair.episodeA : pair.episodeB;
      if (!ep) continue;
      const post = await sidePost(ep, test.platform, test.kind === "trial" ? side : "");
      if (!post?.publishedAt) continue;
      const dueAt = new Date(post.publishedAt.getTime() + test.readAfterHours * HOUR);
      const added = await db()
        .insert(abResults)
        .values({ pairId: pair.id, side, postId: post.id, remoteId: post.remoteId, url: post.url, postedAt: post.publishedAt, dueAt, nextAt: dueAt })
        .onConflictDoNothing()
        .returning({ side: abResults.side });
      if (added.length) {
        found++;
        await db().update(abTests).set({ lockedAt: post.publishedAt }).where(and(eq(abTests.id, test.id), isNull(abTests.lockedAt)));
      }
    }
  }
  return found;
}

/** Instagram's metric names for each of the test's numbers. */
const IG_METRICS: Record<string, string> = {
  views: "views",
  reached: "reach",
  likes: "likes",
  comments: "comments",
  shares: "shares",
  saves: "saved",
  interactions: "total_interactions",
  avgWatchS: "ig_reels_avg_watch_time",
  skipRate: "reels_skip_rate",
  reposts: "reposts",
};
/** Asked for one by one: Reels only, or not offered with every kind of sign-in. */
const EXTRA = new Set(["avgWatchS", "skipRate", "reposts"]);


export class Unanswered extends Error {}

/** One side's numbers now, from the platform. Throws Unanswered when they can't be had yet. */
export async function fetchSide(platform: AbPlatform, post: { accountId: string | null; remoteId: string | null }): Promise<AbSnapshot> {
  if (!post.remoteId) throw new Unanswered("The post has no id on the platform");
  const blank: AbSnapshot = Object.fromEntries(metricsFor(platform).map((m) => [m.key, null]));
  if (platform === "instagram") {
    if (!post.accountId) throw new Unanswered("The Instagram account was disconnected");
    const [acc] = await db().select().from(socialAccounts).where(eq(socialAccounts.id, post.accountId));
    if (!acc) throw new Unanswered("The Instagram account was disconnected");
    const names = Object.entries(IG_METRICS);
    // The usual numbers in one call; the Reel-only ones and reposts each on their own, so a refusal keeps the rest.
    const got = await igPostStatsEach(await authOf(acc), post.remoteId, names.filter(([k]) => !EXTRA.has(k)).map(([, n]) => n), names.filter(([k]) => EXTRA.has(k)).map(([, n]) => n));
    const out = { ...blank };
    for (const [k, n] of names) out[k] = igValue(k, got[n]);
    return out;
  }
  // LinkedIn: from its analytics API when the app has it (Settings: id:secret:analytics), else its export.
  const live = await linkedinLive(post);
  if (live) return { ...blank, ...live };
  const id = linkedinPostId(post.remoteId);
  const [row] = id ? await db().select().from(socialPostStats).where(and(eq(socialPostStats.platform, "linkedin"), eq(socialPostStats.remoteId, id))) : [];
  if (!row) throw new Unanswered("No LinkedIn numbers yet: import LinkedIn's export on Analytics");
  const m = row.metrics;
  return { ...blank, views: m.views ?? null, reached: m.reached ?? null, likes: m.likes ?? null, comments: m.comments ?? null, shares: m.shares ?? null, saves: m.saves ?? null, __export: 1 };
}

/** A LinkedIn post's numbers from LinkedIn's analytics API, or null when Gen can't read them that way. */
async function linkedinLive(post: { accountId: string | null; remoteId: string | null }): Promise<AbSnapshot | null> {
  if (!post.accountId || !post.remoteId || !hasAnalytics(await appFor("linkedin"))) return null;
  const [acc] = await db().select().from(socialAccounts).where(eq(socialAccounts.id, post.accountId));
  if (!acc) return null;
  try {
    const got = await linkedinPostNumbers(await authOf(acc), post.remoteId);
    return Object.fromEntries(Object.keys(LINKEDIN_METRICS).map((k) => [k, got[k] ?? null]));
  } catch (e) {
    // Not approved yet, or the profile wasn't connected again since: the export still works.
    if (e instanceof NoAnalytics) return null;
    throw e;
  }
}

/** Takes the snapshots that are due: each once, never over one already taken. */
async function snapshot(): Promise<number> {
  const due = await db()
    .select({ r: abResults, test: abTests, post: socialPosts })
    .from(abResults)
    .innerJoin(abPairs, eq(abPairs.id, abResults.pairId))
    .innerJoin(abTests, eq(abTests.id, abPairs.testId))
    .leftJoin(socialPosts, eq(socialPosts.id, abResults.postId))
    .where(and(isNull(abResults.takenAt), lte(abResults.nextAt, sql`now()`)))
    .limit(20);
  let taken = 0;
  for (const { r, test, post } of due) {
    const now = new Date();
    const give = r.dueAt && now.getTime() > r.dueAt.getTime() + GIVE_UP_MS[test.platform];
    let metrics: AbSnapshot | null = null;
    let error: string | null = null;
    try {
      const got = await fetchSide(test.platform, { accountId: post?.accountId ?? null, remoteId: r.remoteId });
      // LinkedIn's export (not its API): only numbers imported after the read age count as read at it.
      if (test.platform === "linkedin" && r.dueAt && got.__export === 1) {
        const id = linkedinPostId(r.remoteId ?? "");
        const [row] = id ? await db().select({ at: socialPostStats.updatedAt }).from(socialPostStats).where(and(eq(socialPostStats.platform, "linkedin"), eq(socialPostStats.remoteId, id))) : [];
        if (!row || row.at.getTime() < r.dueAt.getTime()) throw new Unanswered("Waiting for a LinkedIn export imported after the read age");
      }
      // Kept only once every check has passed.
      metrics = Object.fromEntries(Object.entries(got).filter(([k]) => k !== "__export"));
    } catch (e) {
      error = e instanceof MetaError || e instanceof Unanswered ? e.message.slice(0, 300) : "Fetching failed on the server";
      if (!(e instanceof MetaError || e instanceof Unanswered)) console.error("[ab-tests] fetching a side failed:", e);
    }
    if (!metrics && !give) {
      await db().update(abResults).set({ error, attempts: r.attempts + 1, nextAt: new Date(now.getTime() + (test.platform === "linkedin" ? 6 * HOUR : RETRY_MS)), updatedAt: now }).where(and(eq(abResults.pairId, r.pairId), eq(abResults.side, r.side)));
      continue;
    }
    // Given up: the numbers stay missing (null), for the person to type in.
    const snap = metrics ?? Object.fromEntries(metricsFor(test.platform).map((m) => [m.key, null]));
    const ageHours = r.postedAt ? Math.round(((now.getTime() - r.postedAt.getTime()) / HOUR) * 10) / 10 : null;
    const done = await db()
      .update(abResults)
      .set({ metrics: snap, takenAt: now, ageHours, error: metrics ? null : (error ?? "The numbers couldn't be fetched"), nextAt: null, updatedAt: now })
      .where(and(eq(abResults.pairId, r.pairId), eq(abResults.side, r.side), isNull(abResults.takenAt)))
      .returning({ side: abResults.side });
    taken += done.length;
  }
  return taken;
}

/** One pass of the worker's job (also for tests): note posts that went out, take the snapshots that are due. */
export async function abTick(): Promise<{ found: number; taken: number }> {
  const found = await discover();
  return { found, taken: await snapshot() };
}

/** The worker's loop: notes posts that went out and takes the snapshots that are due, every minute. */
export function startAbTests(): () => Promise<void> {
  let stop = false;
  let timer: NodeJS.Timeout | undefined;
  let current: Promise<void> = Promise.resolve();
  const tick = async () => {
    try {
      await abTick();
    } catch (e) {
      console.error(`[ab-tests] ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!stop) timer = setTimeout(run, 60_000);
  };
  const run = () => void (current = tick());
  run();
  return async () => {
    stop = true;
    clearTimeout(timer);
    await Promise.race([current, new Promise((r) => setTimeout(r, 5000))]);
  };
}

/** What's due: sides whose read age has come and that still have no snapshot, and those coming up. */
export async function dueSides(user: User) {
  const tests = await listTests(user);
  const now = Date.now();
  return tests.flatMap((t) =>
    t.pairs.flatMap((p) =>
      (["A", "B"] as const).flatMap((side) => {
        const r = p.results[side];
        if (!r?.dueAt || r.takenAt) return [];
        return [{ test: t, pair: p, side, dueAt: r.dueAt, overdue: new Date(r.dueAt).getTime() <= now, error: r.error }];
      }),
    ),
  ).sort((x, y) => x.dueAt.localeCompare(y.dueAt));
}

