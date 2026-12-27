import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { InputError } from "@/lib/generations";
import { publicUrl } from "@/lib/storage";
import { listAccounts } from "./accounts";
import { canServeMeta } from "./link";
import { dropCopies, episodeMedia, postableMedia } from "./media";
import { accountPlatform, aiLineProblem, CANCELLABLE, SOCIAL, SOCIAL_PLATFORMS, textProblem, type AccountView, type MediaView, type PostView, type SocialPlatform } from "./shared";
import { statsOf } from "./stats";

// Scheduling an episode's posts from its page. The worker sends them (runner.ts).

const { socialPosts, socialAccounts, episodes, series } = schema;

async function ownEpisode(user: User, id: unknown) {
  const parsed = z.string().uuid().safeParse(id);
  const [row] = parsed.success
    ? await db().select({ episode: episodes }).from(episodes).innerJoin(series, eq(series.id, episodes.seriesId)).where(and(eq(episodes.id, parsed.data), eq(series.userId, user.id)))
    : [];
  if (!row) throw new InputError("Episode not found");
  return row.episode;
}

export type PublishingView = {
  accounts: AccountView[];
  posts: PostView[];
  /** What each channel would post now (its own items, or the episode's general ones). */
  media: Record<SocialPlatform, MediaView>;
  /** Why each platform can't be posted to now, or null. */
  problems: Record<SocialPlatform, string | null>;
  /** Why each version of an Instagram trial (A/B tests) can't go out now, or null. */
  versionProblems: Record<"A" | "B", string | null>;
};

type Variant = "" | "A" | "B";
const variant = z.enum(["", "A", "B"]).default("");

async function problemOf(user: User, e: typeof episodes.$inferSelect, platform: SocialPlatform, variant: Variant = ""): Promise<string | null> {
  if ((platform === "instagram" || platform === "facebook") && !canServeMeta()) return "Posting needs Gen on a public https address: Meta downloads the file from here";
  if (!e.platforms?.includes(platform)) return `${SOCIAL[platform].label} isn't on this episode`;
  if (!e.captions?.[platform]?.[SOCIAL[platform].textField]?.trim()) return `Write the ${SOCIAL[platform].label} ${SOCIAL[platform].textField} first`;
  const text = textProblem(platform, e.captions[platform]);
  if (text) return text;
  try {
    await postableMedia(user.id, e.id, platform, variant);
    return null;
  } catch (err) {
    if (err instanceof InputError) return err.message;
    throw err;
  }
}

/** Everything the episode page's Posts tab shows. */
export async function publishingView(user: User, episodeId: string): Promise<PublishingView> {
  const e = await ownEpisode(user, episodeId);
  const [accounts, rows, media, problems] = await Promise.all([
    listAccounts(user),
    db().select({ post: socialPosts, name: socialAccounts.name }).from(socialPosts).leftJoin(socialAccounts, eq(socialAccounts.id, socialPosts.accountId)).where(eq(socialPosts.episodeId, e.id)),
    Promise.all(SOCIAL_PLATFORMS.map((p) => episodeMedia(user.id, e.id, p))),
    Promise.all(SOCIAL_PLATFORMS.map(async (p) => [p, await problemOf(user, e, p)] as const)),
  ]);
  const stats = await statsOf(user.id, rows.map((r) => r.post));
  // Each version of a trial (A/B tests) also shows whether it could go out now.
  const versionProblems = Object.fromEntries(await Promise.all((["A", "B"] as const).map(async (v) => [v, await problemOf(user, e, "instagram", v)] as const)));
  return {
    accounts,
    posts: rows.map(({ post: p, name }) => ({
      platform: p.platform,
      variant: p.variant,
      trial: p.trial,
      accountId: p.accountId,
      accountName: name,
      scheduledAt: p.scheduledAt.toISOString(),
      status: p.status,
      url: p.url,
      error: p.error,
      commentError: p.commentError,
      altered: p.altered,
      playlistId: p.playlistId,
      story: p.story === null ? null : p.story === "done" ? { state: "done" as const } : p.story.startsWith("failed") ? { state: "failed" as const, error: p.story.replace(/^failed: ?/, "") } : { state: "pending" as const },
      stats: stats.get(p.id) ?? null,
    })),
    media: Object.fromEntries(
      SOCIAL_PLATFORMS.map((p, i) => {
        const m = media[i];
        return [p, m.main ? { url: publicUrl(m.main.storageKey), type: m.main.type as "image" | "video", count: m.items.length } : null];
      }),
    ) as Record<SocialPlatform, MediaView>,
    problems: Object.fromEntries(problems) as PublishingView["problems"],
    versionProblems: versionProblems as PublishingView["versionProblems"],
  };
}

const platform = z.enum(SOCIAL_PLATFORMS);
const YEAR_MS = 366 * 24 * 60 * 60_000;

/** Puts a post on the schedule, or moves it; without a time it goes out now. */
export async function schedulePost(user: User, episodeId: string, body: unknown): Promise<void> {
  const parsed = z
    .object({ platform, variant, accountId: z.string().uuid(), at: z.iso.datetime().optional(), altered: z.boolean().default(true), story: z.boolean().default(false), playlistId: z.string().trim().max(64).regex(/^[\w-]*$/).nullish() })
    .safeParse(body);
  if (!parsed.success) throw new InputError("Pick an account and a time");
  const f = parsed.data;
  // Versions A and B are Instagram trial reels: shown to non-followers first, graduated by hand in the app.
  if (f.variant && f.platform !== "instagram") throw new InputError("Versions A and B are Instagram trial reels");
  const e = await ownEpisode(user, episodeId);
  const now = Date.now();
  const at = f.at ? new Date(f.at) : new Date(now);
  if (f.at && at.getTime() < now) throw new InputError("That time has passed. Pick a later one, or Post now.");
  if (at.getTime() > now + YEAR_MS) throw new InputError("Pick a time within a year");
  const account = (await listAccounts(user)).find((a) => a.id === f.accountId && a.platform === accountPlatform(f.platform));
  if (!account) throw new InputError("Account not found");
  if (account.needsReconnect) throw new InputError(`Connect ${account.name} again in Settings first`);
  if (account.endsAt && account.endsAt < at.toISOString()) throw new InputError(`The ${SOCIAL[account.platform].label} sign-in ends before that time. Connect ${account.name} again in Settings, or pick an earlier time.`);
  // The file's kind only changes Facebook's label, which has no text limit to reach.
  const problem = (await problemOf(user, e, f.platform, f.variant)) ?? aiLineProblem(f.platform, e.captions?.[f.platform]?.[SOCIAL[f.platform].textField] ?? "", f.altered, "image");
  if (problem) throw new InputError(problem);
  const fresh = {
    accountId: account.id,
    scheduledAt: at,
    nextAt: at,
    status: "scheduled" as const,
    attempts: 0,
    stepAt: new Date(),
    containerId: null,
    altered: f.altered,
    playlistId: accountPlatform(f.platform) === "youtube" && f.playlistId ? f.playlistId : null,
    // A trial reel isn't shared to the story: that would show it to the followers it's kept from.
    story: f.platform === "instagram" && f.story && !f.variant ? "pending" : null,
    trial: Boolean(f.variant),
    remoteId: null,
    url: null,
    error: null,
    comment: "none" as const,
    commentError: null,
  };
  const saved = await db()
    .insert(socialPosts)
    .values({ episodeId: e.id, platform: f.platform, variant: f.variant, ...fresh })
    // One on its way, out already or waiting to be checked is never started over (each version on its own).
    .onConflictDoUpdate({ target: [socialPosts.episodeId, socialPosts.platform, socialPosts.variant], set: fresh, setWhere: inArray(socialPosts.status, ["scheduled", "failed"]) })
    .returning({ id: socialPosts.id });
  if (!saved.length) throw new InputError(f.variant ? `Version ${f.variant} is already going out, or it's out` : `This episode is already going out on ${SOCIAL[f.platform].label}, or it's out`);
}

/** Takes a post off the schedule (or clears one that failed). Too late once it's being published. */
export async function cancelPost(user: User, episodeId: string, body: unknown): Promise<void> {
  const f = z.object({ platform, variant }).safeParse(body);
  if (!f.success) throw new InputError("Unknown platform");
  const e = await ownEpisode(user, episodeId);
  const gone = await db()
    .delete(socialPosts)
    .where(and(eq(socialPosts.episodeId, e.id), eq(socialPosts.platform, f.data.platform), eq(socialPosts.variant, f.data.variant), inArray(socialPosts.status, [...CANCELLABLE, "failed"])))
    .returning({ id: socialPosts.id });
  for (const p of gone) await dropCopies(p.id);
  if (!gone.length) throw new InputError("It's too late to cancel: it's being published or already out");
}

/** The person looked at a post nobody could confirm: it's out, or it isn't and can be sent again. */
export async function settlePost(user: User, episodeId: string, body: unknown): Promise<void> {
  const f = z.object({ platform, variant, wentOut: z.boolean() }).safeParse(body);
  if (!f.success) throw new InputError("Say whether it went out");
  const e = await ownEpisode(user, episodeId);
  await db()
    .update(socialPosts)
    .set(f.data.wentOut ? { status: "published", error: null, comment: "none", publishedAt: new Date() } : { status: "failed", error: "It didn't go out. Schedule it again when you're ready." })
    .where(and(eq(socialPosts.episodeId, e.id), eq(socialPosts.platform, f.data.platform), eq(socialPosts.variant, f.data.variant), eq(socialPosts.status, "check")));
}
