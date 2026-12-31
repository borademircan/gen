import { and, eq, inArray, lte, ne, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { InputError } from "@/lib/generations";
import { appFor, authOf, renewTokens, type SocialAccount } from "./accounts";
import { commentOn, createPost, mediaState, postUrl, uploadMedia } from "./linkedin";
import { dropCopies, outFile, postableMedia } from "./media";
import { comment, fbPhoto, fbVideo, fbVideoState, igContainer, igContainerState, igLink, igPublish, MetaError, NoAnswer, type Auth } from "./meta";
import { accountPlatform, ACTIVE, LATE_MS, SOCIAL, type PostStatus, type SocialPlatform } from "./shared";
import { postSettings, publishOutcome, publishVideo, tiktokUrl, verifyAddress } from "./tiktok";
import { commentOnVideo, makePublic, setThumbnail, uploadVideo, videoState, videoUrl } from "./youtube";

// Sends due posts, one step at a time (worker only). Two rules keep a post from going out twice:
// a row is claimed before it's worked on, and it's marked "publishing" before the call that makes it
// public. If that call's outcome is unknown, the post is looked up (Instagram, YouTube) or left for the person
// to check (Facebook, LinkedIn, TikTok), never sent again on a guess.

const { socialPosts, socialAccounts, episodes, series } = schema;
type Post = typeof socialPosts.$inferSelect;
type Changes = Partial<typeof socialPosts.$inferInsert>;

const MIN = 60_000;
/** Longer than any single step can take, so a claimed row only comes back if the worker died. */
const LEASE_MS = 10 * MIN;
const MAX_TRIES = 5;
const later = (ms: number) => new Date(Date.now() + ms);
/** These can be asked whether a post went out. */
const canLook = (p: SocialPlatform) => p === "instagram" || accountPlatform(p) === "youtube";
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 500);

/** What to do when the call that publishes didn't clearly work. */
export function afterPublishError(platform: SocialPlatform, e: unknown): "failed" | "retry" | "look" | "check" {
  if (e instanceof MetaError) {
    if (e.limited) return canLook(platform) ? "look" : "retry";
    if (!e.passing) return "failed";
  }
  // Instagram's container and YouTube's video say whether it went out; the others have nothing to ask.
  return canLook(platform) ? "look" : "check";
}

export const backoff = (attempts: number) => Math.min(2 ** attempts, 16) * MIN;

/** Takes the next due row, so no other worker (or tick) works on it at the same time. */
async function claim(): Promise<Post | null> {
  const due = db()
    .select({ id: socialPosts.id })
    .from(socialPosts)
    .where(and(lte(socialPosts.nextAt, sql`now()`), or(inArray(socialPosts.status, ACTIVE), and(eq(socialPosts.status, "published"), eq(socialPosts.comment, "pending")))))
    .orderBy(socialPosts.nextAt)
    .limit(1)
    .for("update", { skipLocked: true });
  const [row] = await db()
    .update(socialPosts)
    .set({ nextAt: later(LEASE_MS) })
    .where(inArray(socialPosts.id, due))
    .returning();
  return row ?? null;
}

/** Changes the row only if it's still where we left it: false when the person cancelled meanwhile. */
async function move(p: Post, set: Changes): Promise<boolean> {
  const rows = await db()
    .update(socialPosts)
    .set({ ...set, ...(set.status && set.status !== p.status ? { stepAt: new Date() } : {}) })
    .where(and(eq(socialPosts.id, p.id), eq(socialPosts.status, p.status)))
    .returning();
  if (rows[0]) Object.assign(p, rows[0]);
  return rows.length > 0;
}

async function finish(p: Post, status: Extract<PostStatus, "failed" | "check">, error: string) {
  if (await move(p, { status, error })) console.error(`[social] post ${p.id} (${p.platform}) ${status}: ${error}`);
  await dropCopies(p.id);
}

async function published(p: Post, remoteId: string | null, url: string | null, note: string | null = null) {
  // Without the post's id there is nothing to comment on.
  const noComment = p.comment === "pending" && !remoteId ? ({ comment: "failed", commentError: "Post the first comment yourself: Instagram didn't say which post it made" } as const) : {};
  if (!(await move(p, { status: "published", remoteId, url, error: note, attempts: 0, publishedAt: new Date(), nextAt: later(10_000), ...noComment }))) return;
  console.info(`[social] post ${p.id} (${p.platform}) published`);
  await dropCopies(p.id);
  const others = await db()
    .select({ id: socialPosts.id })
    .from(socialPosts)
    .where(and(eq(socialPosts.episodeId, p.episodeId), ne(socialPosts.status, "published")))
    .limit(1);
  await db()
    .update(episodes)
    .set({
      ...(others.length ? {} : { status: "published" as const }),
      ...(url ? { publishedUrl: sql`case when ${episodes.publishedUrl} = '' then ${url} else ${episodes.publishedUrl} end` } : {}),
      updatedAt: new Date(),
    })
    .where(eq(episodes.id, p.episodeId));
}

type Context = { userId: string; text: string; fields: Record<string, string>; firstComment: string; account: SocialAccount; auth: Auth };

async function contextOf(p: Post): Promise<Context> {
  const [row] = await db()
    .select({ captions: episodes.captions, userId: series.userId, account: socialAccounts })
    .from(episodes)
    .innerJoin(series, eq(series.id, episodes.seriesId))
    .leftJoin(socialAccounts, eq(socialAccounts.id, p.accountId ?? sql`null`))
    .where(eq(episodes.id, p.episodeId));
  if (!row?.account) throw new InputError("The account was disconnected");
  const fields = row.captions?.[p.platform] ?? {};
  return { userId: row.userId, fields, text: fields[SOCIAL[p.platform].textField]?.trim() ?? "", firstComment: fields.firstComment?.trim() ?? "", account: row.account, auth: await authOf(row.account) };
}

/** Before anything is public: makes Instagram's container, uploads LinkedIn's or YouTube's file, or sends the post to the Page or TikTok. */
async function begin(p: Post, c: Context) {
  if (!c.text) throw new InputError(`The ${SOCIAL[p.platform].label} text is empty`);
  const media = await postableMedia(c.userId, p.episodeId, p.platform);
  const comments = c.firstComment ? ("pending" as const) : ("none" as const);
  if (p.platform === "instagram") {
    if (!(await move(p, { status: "preparing", comment: comments }))) return;
    const containerId = await igContainer(c.auth, c.account.remoteId, await outFile(p.id, p.platform, media), c.text);
    await move(p, { containerId, attempts: 0, nextAt: later(5_000) });
    return;
  }
  if (p.platform === "linkedin") {
    if (!(await move(p, { status: "preparing", comment: comments }))) return;
    const { main, cover } = media;
    // The episode's thumbnail, when it's tall or wide like the video.
    const fits = cover?.width && cover.height && main.width && main.height && cover.height > cover.width === main.height > main.width;
    const { id: containerId, note } = await uploadMedia(c.auth, c.account.remoteId, main, fits ? cover : null);
    await move(p, { containerId, error: note, attempts: 0, stepAt: new Date(), nextAt: later(10_000) });
    return;
  }
  if (accountPlatform(p.platform) === "youtube") {
    if (!(await move(p, { status: "preparing", comment: comments }))) return;
    const { description = "", tags = "" } = c.fields;
    const containerId = await uploadVideo(c.auth, media.main, { title: c.text, description: description.trim(), tags, altered: p.altered });
    await move(p, { containerId, attempts: 0, stepAt: new Date(), nextAt: later(20_000) });
    return;
  }
  if (p.platform === "tiktok") return beginTikTok(p, c, media);
  const file = await outFile(p.id, p.platform, media);
  if (!(await move(p, { status: "publishing", comment: comments, nextAt: later(LEASE_MS) }))) return dropCopies(p.id);
  let id: string;
  try {
    id = file.type === "video" ? await fbVideo(c.auth, c.account.remoteId, file.url, c.text) : await fbPhoto(c.auth, c.account.remoteId, file.url, c.text);
  } catch (e) {
    return publishFailed(p, c, e);
  }
  if (file.type === "video") await move(p, { status: "confirming", remoteId: id, attempts: 0, nextAt: later(15_000) });
  else await published(p, id, `https://www.facebook.com/${id}`);
}

async function beginTikTok(p: Post, c: Context, media: Awaited<ReturnType<typeof postableMedia>>) {
  const app = await appFor("tiktok");
  if (!app) throw new InputError("Save your TikTok app in Settings first");
  await verifyAddress(app);
  const { maxS, isPrivate, off } = await postSettings(c.auth, c.account.remoteId);
  if (isPrivate) throw new InputError(`${c.account.name} is a private account: make it public in the TikTok app first`);
  if (maxS && media.main.durationS && media.main.durationS > maxS) throw new InputError(`${c.account.name} can post videos up to ${maxS} seconds; this one is ${Math.ceil(media.main.durationS)}`);
  const file = await outFile(p.id, p.platform, media);
  if (file.type !== "video") throw new InputError("Gen posts videos to TikTok, and this episode has an image");
  // Commenting needs a permission Gen doesn't ask TikTok for.
  const comments = c.firstComment ? ({ comment: "failed", commentError: "Post the first comment yourself: Gen can't comment on TikTok" } as const) : ({ comment: "none", commentError: null } as const);
  if (!(await move(p, { status: "publishing", ...comments, nextAt: later(LEASE_MS) }))) return dropCopies(p.id);
  let containerId: string;
  try {
    containerId = await publishVideo(c.auth, c.account.remoteId, { url: file.url, coverUrl: file.coverUrl, caption: c.text, altered: p.altered, off });
  } catch (e) {
    return publishFailed(p, c, e);
  }
  await move(p, { status: "confirming", containerId, attempts: 0, nextAt: later(20_000) });
}

/** Said when a YouTube video was uploaded but not published. */
const KEPT_PRIVATE = ". The video is on your channel as private: publish it in YouTube Studio, or delete it there before posting again.";

async function publishFailed(p: Post, c: Context, e: unknown) {
  if (e instanceof MetaError && e.badToken) await needsReconnect(c.account);
  const next = afterPublishError(p.platform, e);
  if (next === "failed") return finish(p, "failed", `${reason(e)}${accountPlatform(p.platform) === "youtube" ? KEPT_PRIVATE : ""}`);
  if (next === "check") return finish(p, "check", `${SOCIAL[p.platform].label} didn't say whether it went out (${reason(e)}). Look at your ${SOCIAL[p.platform].account} before trying again.`);
  if (p.attempts + 1 >= MAX_TRIES) return finish(p, next === "look" ? "check" : "failed", reason(e));
  // "look" stays at publishing (so it can't be cancelled): the next try asks the platform about it first.
  await move(p, { status: next === "look" ? "publishing" : "scheduled", attempts: p.attempts + 1, nextAt: later(backoff(p.attempts + 1)) });
}

async function publishInstagram(p: Post, c: Context) {
  const { state, detail } = await igContainerState(c.auth, p.containerId!);
  if (state === "PUBLISHED") return published(p, null, null);
  if (state === "ERROR" || state === "EXPIRED") return finish(p, "failed", `Instagram couldn't use the file: ${detail || state.toLowerCase()}`);
  if (state !== "FINISHED") {
    if (Date.now() - p.stepAt.getTime() > 45 * MIN) return finish(p, "failed", "Instagram was still processing the file after 45 minutes");
    await move(p, { nextAt: later(15_000) });
    return;
  }
  if (!(await move(p, { status: "publishing", nextAt: later(LEASE_MS) }))) return;
  let id: string;
  try {
    id = await igPublish(c.auth, c.account.remoteId, p.containerId!);
  } catch (e) {
    return publishFailed(p, c, e);
  }
  await published(p, id, await igLink(c.auth, id).catch(() => null));
}

async function publishLinkedIn(p: Post, c: Context) {
  const { state, detail } = await mediaState(c.auth, p.containerId!);
  if (state === "error") return finish(p, "failed", `LinkedIn couldn't use the video${detail ? `: ${detail}` : ""}`);
  const waited = Date.now() - p.stepAt.getTime();
  // Where LinkedIn won't say, a video gets two minutes to be processed.
  if (state === "working" || (state === "unknown" && p.containerId!.startsWith("urn:li:video:") && waited < 2 * MIN)) {
    if (waited > 45 * MIN) return finish(p, "failed", "LinkedIn was still processing the video after 45 minutes");
    await move(p, { nextAt: later(15_000) });
    return;
  }
  if (!(await move(p, { status: "publishing", nextAt: later(LEASE_MS) }))) return;
  let urn: string;
  try {
    urn = await createPost(c.auth, c.account.remoteId, c.text, p.containerId!);
  } catch (e) {
    return publishFailed(p, c, e);
  }
  await published(p, urn, postUrl(urn), p.error);
}

async function publishYouTube(p: Post, c: Context) {
  const id = p.containerId!;
  const url = videoUrl(id, p.platform === "youtube_shorts");
  const { state, detail, settings } = await videoState(c.auth, id);
  // An earlier try worked without saying so.
  if (state === "public") return published(p, id, url);
  if (state === "error") return finish(p, "failed", `YouTube couldn't use the video: ${detail}`);
  if (state === "working") {
    if (Date.now() - p.stepAt.getTime() > 180 * MIN) return finish(p, "failed", `YouTube was still processing the video after 3 hours${KEPT_PRIVATE}`);
    await move(p, { nextAt: later(20_000) });
    return;
  }
  // The episode's thumbnail, when its shape fits. Without it YouTube picks a frame, so the video still goes out.
  const { cover } = await postableMedia(c.userId, p.episodeId, p.platform);
  const fits = cover?.width && cover.height && (p.platform === "youtube_shorts" ? cover.height > cover.width : cover.width > cover.height);
  const note = fits ? await setThumbnail(c.auth, id, cover).then(() => null, (e: unknown) => `The video is out, but YouTube didn't take the thumbnail: ${reason(e)}`) : null;
  if (!(await move(p, { status: "publishing", nextAt: later(LEASE_MS) }))) return;
  try {
    await makePublic(c.auth, id, settings);
  } catch (e) {
    return publishFailed(p, c, e);
  }
  await published(p, id, url, note);
}

const PUBLISH = { instagram: publishInstagram, linkedin: publishLinkedIn, youtube: publishYouTube, youtube_shorts: publishYouTube };

async function confirmFacebook(p: Post, c: Context) {
  const { state, detail } = await fbVideoState(c.auth, p.remoteId!);
  if (state === "ready") return published(p, p.remoteId, `https://www.facebook.com/${p.remoteId}`);
  if (state === "error") return finish(p, "failed", `Facebook couldn't use the video: ${detail}`);
  if (Date.now() - p.stepAt.getTime() > 60 * MIN) return finish(p, "check", "Facebook took the video but was still processing it after an hour. Look at your Page.");
  await move(p, { nextAt: later(20_000) });
}

async function confirmTikTok(p: Post, c: Context) {
  const { state, detail, postId } = await publishOutcome(c.auth, c.account.remoteId, p.containerId!);
  if (state === "error") return finish(p, "failed", `TikTok didn't publish the video${detail ? `: ${detail}` : ""}`);
  const waited = Date.now() - p.stepAt.getTime();
  if (state === "out" && postId) return published(p, postId, tiktokUrl(c.account.name, postId));
  // The post's id can come some minutes later.
  if (state === "out" && waited > 15 * MIN) return published(p, null, null, "It's out, but TikTok didn't give a link to it");
  if (waited > 90 * MIN) return finish(p, "check", "TikTok took the video but was still processing it after 90 minutes. Look at your TikTok account.");
  await move(p, { nextAt: later(30_000) });
}

async function firstComment(p: Post) {
  // Marked before the call: if the worker stops in between, it isn't posted a second time.
  if (!(await move(p, { comment: "failed", commentError: "It isn't clear whether the first comment went out" }))) return;
  try {
    const c = await contextOf(p);
    if (c.firstComment && p.platform === "linkedin") await commentOn(c.auth, c.account.remoteId, p.remoteId!, c.firstComment);
    else if (c.firstComment && (p.platform === "youtube" || p.platform === "youtube_shorts")) await commentOnVideo(c.auth, c.account.remoteId, p.remoteId!, c.firstComment);
    else if (c.firstComment && (p.platform === "instagram" || p.platform === "facebook")) await comment(p.platform, c.auth, p.remoteId!, c.firstComment);
    await move(p, { comment: c.firstComment ? "done" : "none", commentError: null });
  } catch (e) {
    if (!(e instanceof NoAnswer)) await move(p, { commentError: `The first comment didn't go out: ${reason(e)}` });
    console.error(`[social] first comment of post ${p.id} failed: ${reason(e)}`);
  }
}

const needsReconnect = (a: SocialAccount) => db().update(socialAccounts).set({ needsReconnect: true }).where(eq(socialAccounts.id, a.id));

async function step(p: Post) {
  if (p.status === "published") return firstComment(p);
  // Claimed again while publishing: the worker stopped during the call. Instagram and YouTube can be asked, below.
  if (p.status === "publishing" && !canLook(p.platform)) return finish(p, "check", `Gen stopped while posting. Look at your ${SOCIAL[p.platform].account} before trying again.`);
  if (p.status === "scheduled" && Date.now() - p.scheduledAt.getTime() > LATE_MS) {
    return finish(p, "failed", "Gen wasn't running at its time, and it's now over 2 hours late. Pick a new time.");
  }
  let c: Context | undefined;
  try {
    c = await contextOf(p);
    if (p.status === "confirming") await (p.platform === "tiktok" ? confirmTikTok : confirmFacebook)(p, c);
    else if (p.containerId && p.platform !== "facebook" && p.platform !== "tiktok") await PUBLISH[p.platform](p, c);
    else await begin(p, c);
  } catch (e) {
    // Only steps before (or after) the publishing call land here, so trying again is safe.
    if (c && e instanceof MetaError && e.badToken) await needsReconnect(c.account);
    const tryAgain = !(e instanceof InputError) && !(e instanceof MetaError && !e.passing) && p.attempts + 1 < MAX_TRIES;
    if (tryAgain) await move(p, { attempts: p.attempts + 1, nextAt: later(backoff(p.attempts + 1)) });
    // Once the publishing call was made, it may well be out.
    else await finish(p, p.status === "confirming" || p.status === "publishing" ? "check" : "failed", reason(e));
  }
}

/** Works through everything due now. */
export async function runDue(stopped: () => boolean = () => false): Promise<void> {
  for (let p = await claim(); p; p = stopped() ? null : await claim()) await step(p);
}

/** Looks for due posts every 10 seconds, and renews tokens every hour. Returns how to stop. */
export function startSocial(): () => Promise<void> {
  let stop = false;
  let renewAt = 0;
  let timer: NodeJS.Timeout | undefined;
  let current: Promise<void> = Promise.resolve();
  const tick = async () => {
    try {
      if (Date.now() >= renewAt) {
        renewAt = Date.now() + 60 * MIN;
        await renewTokens();
      }
      await runDue(() => stop);
    } catch (e) {
      console.error(`[social] ${reason(e)}`);
    }
    if (!stop) timer = setTimeout(run, 10_000);
  };
  const run = () => void (current = tick());
  run();
  return async () => {
    stop = true;
    clearTimeout(timer);
    await current;
  };
}
