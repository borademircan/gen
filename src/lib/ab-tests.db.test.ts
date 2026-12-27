// Runs against a real, throwaway Postgres only when TEST_DATABASE_URL is set (never the live one):
//   TEST_DATABASE_URL=postgres://…/scratch pnpm test:db
// It migrates that database from scratch and checks what only the database can enforce: a side's
// snapshot is taken once, at its read age, and later totals never write over it.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

// Instagram's answers, mocked: nothing reaches Meta.
const ig = vi.hoisted(() => ({ numbers: { views: 1200, reach: 900, likes: 80, comments: 5, saved: 9, shares: 4, total_interactions: 98, ig_reels_avg_watch_time: 7300 } as Record<string, number | undefined> }));
vi.mock("@/lib/social/meta", async (orig) => ({
  ...(await orig<typeof import("@/lib/social/meta")>()),
  igPostStatsEach: vi.fn(async (_a: unknown, _id: string, metrics: string[], extras: string[] = []) => Object.fromEntries([...metrics, ...extras].map((m) => [m, ig.numbers[m]]))),
}));
vi.mock("@/lib/social/accounts", async (orig) => ({ ...(await orig<typeof import("@/lib/social/accounts")>()), authOf: vi.fn(async () => ({ token: "t", host: "graph.instagram.com" })) }));

describe.skipIf(!url)("A/B snapshots in the database", () => {
  let mod: typeof import("./ab-tests");
  let dbm: typeof import("@/db");
  let user: typeof import("@/db/schema").users.$inferSelect;
  let testId: string;

  beforeAll(async () => {
    dbm = await import("@/db");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    await migrate(dbm.db(), { migrationsFolder: "drizzle" });
    mod = await import("./ab-tests");
    const { users, series, episodes, socialAccounts, socialPosts } = dbm.schema;
    const d = dbm.db();
    [user] = await d.insert(users).values({ email: `ab-${Date.now()}@test.invalid`, name: "Test" }).returning();
    const [s] = await d.insert(series).values({ userId: user.id, name: "S", color: "#fff" }).returning();
    const [e1, e2] = await d.insert(episodes).values([{ seriesId: s.id, number: 1, title: "One" }, { seriesId: s.id, number: 2, title: "Two" }]).returning();
    const [acc] = await d.insert(socialAccounts).values({ userId: user.id, platform: "instagram", remoteId: "ig1", name: "me", tokenCipher: "x" }).returning();
    const out = new Date(Date.now() - 200 * 3600_000);
    const post = (episodeId: string, remoteId: string) => ({ episodeId, platform: "instagram" as const, accountId: acc.id, scheduledAt: out, nextAt: out, status: "published" as const, remoteId, url: `https://instagram.com/p/${remoteId}`, publishedAt: out });
    await d.insert(socialPosts).values([post(e1.id, "m1"), post(e2.id, "m2")]);
    const t = await mod.createTest(user, { name: "Carousel vs video", platform: "instagram", kind: "pairs", aLabel: "Carousel", bLabel: "Video", metric: "saves", pairs: [{ episodeA: e1.id, episodeB: e2.id }] });
    testId = t.id;
  });
  afterAll(async () => {
    if (user) await dbm.db().delete(dbm.schema.users).where((await import("drizzle-orm")).eq(dbm.schema.users.id, user.id));
  });

  it("notes both sides, fixes the metric, and reads them once at the read age", async () => {
    expect(await mod.abTick()).toEqual({ found: 2, taken: 2 });
    const t = (await mod.getTest(user, testId))!;
    expect(t.locked).toBe(true);
    expect(t.pairs[0].results.A?.metrics).toMatchObject({ views: 1200, saves: 9, avgWatchS: 7.3, reposts: null, skipRate: null });
    expect(t.pairs[0].results.A?.ageHours).toBeGreaterThanOrEqual(168);
    await expect(mod.updateTest(user, testId, { metric: "likes" })).rejects.toThrow(/can't change once/);
  });

  it("never writes later totals over a snapshot", async () => {
    ig.numbers.views = 99_999;
    ig.numbers.saved = 500;
    expect(await mod.abTick()).toEqual({ found: 0, taken: 0 });
    const t = (await mod.getTest(user, testId))!;
    expect(t.pairs[0].results.A?.metrics).toMatchObject({ views: 1200, saves: 9 });
  });

  it("lets a missing number be typed in, marked, and refuses to change a read one", async () => {
    const pairId = (await mod.getTest(user, testId))!.pairs[0].id;
    const t = await mod.enterResult(user, testId, { pairId, side: "B", values: { reposts: 3 } });
    expect(t.pairs[0].results.B).toMatchObject({ manual: ["reposts"], metrics: expect.objectContaining({ reposts: 3, views: 1200 }) });
    await expect(mod.enterResult(user, testId, { pairId, side: "B", values: { views: 1 } })).rejects.toThrow(/already read/);
  });

  it("LinkedIn: waits for an export imported after the read age, and never keeps an earlier one", async () => {
    const { series, episodes, socialAccounts, socialPosts, socialPostStats, abResults } = dbm.schema;
    const { eq } = await import("drizzle-orm");
    const d = dbm.db();
    const [s] = await d.insert(series).values({ userId: user.id, name: "L", color: "#fff" }).returning();
    const [e1, e2] = await d.insert(episodes).values([{ seriesId: s.id, number: 1, title: "L1" }, { seriesId: s.id, number: 2, title: "L2" }]).returning();
    const [acc] = await d.insert(socialAccounts).values({ userId: user.id, platform: "linkedin", remoteId: "me", name: "me", tokenCipher: "x" }).returning();
    const out = new Date(Date.now() - 200 * 3600_000);
    const ids = ["7325786486870552578", "7325786486870552579"];
    await d.insert(socialPosts).values([e1, e2].map((e, i) => ({ episodeId: e.id, platform: "linkedin" as const, accountId: acc.id, scheduledAt: out, nextAt: out, status: "published" as const, remoteId: `urn:li:share:${ids[i]}`, publishedAt: out })));
    // An export imported a day after the posts went out: before their day-7 read age.
    const early = new Date(out.getTime() + 24 * 3600_000);
    await d.insert(socialPostStats).values(ids.map((id) => ({ userId: user.id, platform: "linkedin" as const, account: "me", remoteId: id, postedAt: out, metrics: { views: 50 }, updatedAt: early })));
    const t = await mod.createTest(user, { name: "LinkedIn", platform: "linkedin", kind: "pairs", aLabel: "PDF", bLabel: "Video", metric: "views", pairs: [{ episodeA: e1.id, episodeB: e2.id }] });
    const pairId = t.pairs[0].id;
    await mod.abTick();
    let r = (await mod.getTest(user, t.id))!.pairs[0].results;
    expect(r.A).toMatchObject({ takenAt: null, error: expect.stringMatching(/imported after the read age/) });
    // A fresh export (after the read age) is taken, and from then on kept as it is.
    await d.update(socialPostStats).set({ metrics: { views: 777 }, updatedAt: new Date() }).where(eq(socialPostStats.userId, user.id));
    await d.update(abResults).set({ nextAt: new Date() }).where(eq(abResults.pairId, pairId));
    await mod.abTick();
    r = (await mod.getTest(user, t.id))!.pairs[0].results;
    expect(r.A?.metrics).toMatchObject({ views: 777, sends: null });
    expect(r.A?.metrics).not.toHaveProperty("__export");
  });
});
