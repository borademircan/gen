// Runs against a real, throwaway Postgres only when TEST_DATABASE_URL is set (never the live one):
//   TEST_DATABASE_URL=postgres://…/scratch pnpm test:db
// Checks what the database enforces for a trial's two versions: normal posts stay one per episode and
// platform, each version is one post, and each version posts its own video.
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

describe.skipIf(!url)("Instagram trial versions in the database", () => {
  let dbm: typeof import("@/db");
  let media: typeof import("./media");
  let orm: typeof import("drizzle-orm");
  let userId = "";
  let episodeId = "";
  const at = new Date(Date.now() + 3600_000);

  beforeAll(async () => {
    dbm = await import("@/db");
    orm = await import("drizzle-orm");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    await migrate(dbm.db(), { migrationsFolder: "drizzle" });
    media = await import("./media");
    const { users, series, episodes, models, generations, assets, episodeItems } = dbm.schema;
    const d = dbm.db();
    const [u] = await d.insert(users).values({ email: `versions-${Date.now()}@test.invalid` }).returning();
    userId = u.id;
    const [s] = await d.insert(series).values({ userId, name: "S", color: "#fff" }).returning();
    const [e] = await d.insert(episodes).values({ seriesId: s.id, number: 1, title: "One" }).returning();
    episodeId = e.id;
    await d.insert(models).values({ id: "test-video", provider: "mock", endpoint: "mock/video", kind: "video", name: "Test", tier: "budget", pricing: { unit: "second", usd: 0 } }).onConflictDoNothing();
    // Three finished videos: the episode's own, version B's, and one linked for version A.
    const video = async (name: string) => {
      const [g] = await d.insert(generations).values({ userId, kind: "video", modelId: "test-video", inputs: {}, status: "succeeded", estCostMicros: 0 }).returning();
      await d.insert(assets).values({ generationId: g.id, type: "video", storageKey: `test/${name}.mp4`, contentType: "video/mp4", width: 1080, height: 1920, durationS: 20 });
      return g.id;
    };
    const own = await video("own");
    const b = await video("b");
    await d.insert(episodeItems).values([
      { episodeId, kind: "generation", itemId: own, role: "video", platform: "" },
      { episodeId, kind: "generation", itemId: b, role: "video", platform: "instagram:B" },
    ]);
  });
  afterAll(async () => {
    if (userId) await dbm.db().execute(orm.sql`delete from episodes where series_id in (select id from series where user_id = ${userId})`);
  });

  const row = (variant: "" | "A" | "B") => ({ episodeId, platform: "instagram" as const, variant, trial: variant !== "", scheduledAt: at, nextAt: at });

  it("keeps normal posts to one per episode and platform, and each version to one post", async () => {
    const { socialPosts } = dbm.schema;
    const d = dbm.db();
    await d.insert(socialPosts).values([row(""), row("A"), row("B")]);
    // Postgres refuses it as a unique violation (23505); Drizzle wraps that error.
    const code = (p: Promise<unknown>) => p.then(() => "inserted", (e: { cause?: { code?: string } }) => e.cause?.code);
    expect(await code(d.insert(socialPosts).values(row("")))).toBe("23505");
    expect(await code(d.insert(socialPosts).values(row("B")))).toBe("23505");
  });

  it("schedules again over a version's own row only (the conflict target matches the index)", async () => {
    const { socialPosts } = dbm.schema;
    const changed = await dbm
      .db()
      .insert(socialPosts)
      .values(row("A"))
      .onConflictDoUpdate({ target: [socialPosts.episodeId, socialPosts.platform, socialPosts.variant], set: { attempts: 7 } })
      .returning({ variant: socialPosts.variant, attempts: socialPosts.attempts });
    expect(changed).toEqual([{ variant: "A", attempts: 7 }]);
    const all = await dbm.db().select({ variant: socialPosts.variant, attempts: socialPosts.attempts }).from(socialPosts).where(orm.eq(socialPosts.episodeId, episodeId));
    expect(all.sort((x, y) => x.variant.localeCompare(y.variant))).toEqual([
      { variant: "", attempts: 0 },
      { variant: "A", attempts: 7 },
      { variant: "B", attempts: 0 },
    ]);
  });

  it("posts each version's own video: B its own, A the episode's when it has none of its own", async () => {
    const keyOf = async (variant: "" | "A" | "B") => (await media.episodeMedia(userId, episodeId, "instagram", variant)).main?.storageKey ?? null;
    expect(await keyOf("")).toBe("test/own.mp4");
    expect(await keyOf("B")).toBe("test/b.mp4");
    expect(await keyOf("A")).toBe("test/own.mp4");
  });
});
