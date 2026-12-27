import { and, eq, inArray, like, lte, ne, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { InputError } from "@/lib/generations";
import { authOf, renewTokens, type SocialAccount } from "./accounts";
import { commentOn, createPost, mediaState, postUrl, uploadDocument, uploadMedia } from "./linkedin";
import { carouselPdf, dropCopies, outFile, outFiles, postableMedia, storyFiles } from "./media";
import { comment, fbAlbumPost, fbMarkAi, fbPhoto, fbUnpublishedPhoto, fbVideo, fbVideoState, igCarousel, igCarouselItem, igStoryItem, igContainer, igContainerState, igLink, igPublish, MetaError, NoAnswer, type Auth } from "./meta";
import { accountPlatform, ACTIVE, aiLineProblem, postText, LATE_MS, SOCIAL, type PostStatus, type SocialPlatform } from "./shared";
import { notify, notifyPost, notifyReconnect } from "@/lib/notifications";
import { addToPlaylist, commentOnVideo, makePublic, setThumbnail, uploadVideo, videoState, videoUrl } from "./youtube";

// Sends due posts, one step at a time (worker only). Two rules keep a post from going out twice:
// a row is claimed before it's worked on, and it's marked "publishing" before the call that makes it
// public. If that call's outcome is unknown, the post is looked up (Instagram, YouTube) or left for the person
// to check (Facebook, LinkedIn), never sent again on a guess.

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
    .where(
      and(
        lte(socialPosts.nextAt, sql`now()`),
        or(
          inArray(socialPosts.status, ACTIVE),
          and(eq(socialPosts.status, "published"), or(eq(socialPosts.comment, "pending"), eq(socialPosts.story, "pending"), like(socialPosts.story, "made:%"))),
        ),
      ),
    )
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
  if (await move(p, { status, error })) {
    console.error(`[social] post ${p.id} (${p.platform}) ${status}: ${error}`);
    await notifyPost(p.id, status, error);
  }
  await dropCopies(p.id);
}

async function published(p: Post, remoteId: string | null, url: string | null, note: string | null = null) {
  // Without the post's id there is nothing to comment on.
  const noComment = p.comment === "pending" && !remoteId ? ({ comment: "failed", commentError: "Post the first comment yourself: Instagram didn't say which post it made" } as const) : {};
  if (!(await move(p, { status: "published", remoteId, url, error: note, attempts: 0, publishedAt: new Date(), nextAt: later(10_000), ...noComment }))) return;
  console.info(`[social] post ${p.id} (${p.platform}) published`);
  await notifyPost(p.id, "published");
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

type Context = { userId: string; title: string; text: string; fields: Record<string, string>; firstComment: string; account: SocialAccount; auth: Auth };

async function contextOf(p: Post): Promise<Context> {
  const [row] = await db()
    .select({ captions: episodes.captions, title: episodes.title, userId: series.userId, account: socialAccounts })
    .from(episodes)
    .innerJoin(series, eq(series.id, episodes.seriesId))
    .leftJoin(socialAccounts, eq(socialAccounts.id, p.accountId ?? sql`null`))
    .where(eq(episodes.id, p.episodeId));
  if (!row?.account) throw new InputError("The account was disconnected");
  const fields = row.captions?.[p.platform] ?? {};
  const text = fields[SOCIAL[p.platform].textField]?.trim() ?? "";
  return { userId: row.userId, title: row.title, fields, text, firstComment: fields.firstComment?.trim() ?? "", account: row.account, auth: await authOf(row.account) };
}

/** Before anything is public: makes Instagram's container, uploads LinkedIn's or YouTube's file, or sends the post to the Page. */
async function begin(p: Post, c: Context) {
  if (!c.text) throw new InputError(`The ${SOCIAL[p.platform].label} text is empty`);
  // A trial's version posts its own video (lib/social/media.ts episodeMedia).
  const media = await postableMedia(c.userId, p.episodeId, p.platform, p.variant);
  const long = aiLineProblem(p.platform, c.text, p.altered, media.main.type as "image" | "video");
  if (long) throw new InputError(long);
  const comments = c.firstComment ? ("pending" as const) : ("none" as const);
  if (p.platform === "instagram") {
    if (!(await move(p, { status: "preparing", comment: comments }))) return;
    if (media.items.length > 1) {
      // A carousel: a container per file first; the carousel's own is made once they're all ready.
      const children: string[] = [];
      for (const file of await outFiles(p.id, media.items, p.altered)) children.push(await igCarouselItem(c.auth, c.account.remoteId, file));
      await move(p, { containerId: `${CAROUSEL}${children.join(",")}`, attempts: 0, nextAt: later(5_000) });
      return;
    }
    const containerId = await igContainer(c.auth, c.account.remoteId, await outFile(p.id, p.platform, media, p.altered), c.text, p.altered, p.trial);
    await move(p, { containerId, attempts: 0, nextAt: later(5_000) });
    return;
  }
  if (p.platform === "linkedin") {
    if (!(await move(p, { status: "preparing", comment: comments }))) return;
    if (media.items.length > 1) {
      // A carousel goes to LinkedIn as a PDF document, a page per image: its swipeable post.
      const containerId = await uploadDocument(c.auth, c.account.remoteId, await carouselPdf(media.items));
      await move(p, { containerId, attempts: 0, stepAt: new Date(), nextAt: later(10_000) });
      return;
    }
    const { main, cover } = media;
    // The episode's thumbnail, when it's tall or wide like the video.
    const fits = cover?.width && cover.height && main.width && main.height && cover.height > cover.width === main.height > main.width;
    const { id: containerId, note } = await uploadMedia(c.auth, c.account.remoteId, main, fits ? cover : null, p.altered);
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
  if (media.items.length > 1) {
    // An album post: the photos go up unpublished (nothing shows yet), then one post shows them all.
    const photos: string[] = [];
    for (const f of await outFiles(p.id, media.items, p.altered)) photos.push(await fbUnpublishedPhoto(c.auth, c.account.remoteId, f.url));
    if (!(await move(p, { status: "publishing", comment: comments, nextAt: later(LEASE_MS) }))) return dropCopies(p.id);
    let postId: string;
    try {
      postId = await fbAlbumPost(c.auth, c.account.remoteId, photos, c.text);
    } catch (e) {
      return publishFailed(p, c, e);
    }
    return published(p, postId, `https://www.facebook.com/${postId}`, await markAi(p, c, postId));
  }
  const file = await outFile(p.id, p.platform, media, p.altered);
  if (!(await move(p, { status: "publishing", comment: comments, nextAt: later(LEASE_MS) }))) return dropCopies(p.id);
  let id: string;
  try {
    id = file.type === "video" ? await fbVideo(c.auth, c.account.remoteId, file.url, postText(p.platform, c.text, p.altered, "video")) : await fbPhoto(c.auth, c.account.remoteId, file.url, c.text);
  } catch (e) {
    return publishFailed(p, c, e);
  }
  if (file.type === "video") await move(p, { status: "confirming", remoteId: id, attempts: 0, nextAt: later(15_000) });
  else await published(p, id, `https://www.facebook.com/${id}`, await markAi(p, c, id));
}

/** A Facebook photo or album post that's out: its AI label, when asked. Says why it isn't on, without failing the post. */
async function markAi(p: Post, c: Context, postId: string): Promise<string | null> {
  if (!p.altered) return null;
  try {
    await fbMarkAi(c.auth, postId);
    return null;
  } catch (e) {
    console.error(`[social] AI label on post ${p.id} failed: ${reason(e)}`);
    return `The post is out, but Facebook didn't take its AI label: ${reason(e)}. Add it from the post's menu on Facebook if you want it.`;
  }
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

/** A carousel's file containers, kept in containerId until the carousel's own container is made. */
const CAROUSEL = "carousel:";

/** Waits for every file of a carousel to be ready, then makes the carousel's container (nothing public yet). */
async function prepareCarousel(p: Post, c: Context) {
  const children = p.containerId!.slice(CAROUSEL.length).split(",").filter(Boolean);
  for (const [i, id] of children.entries()) {
    const { state, detail } = await igContainerState(c.auth, id);
    if (state === "ERROR" || state === "EXPIRED") return finish(p, "failed", `Instagram couldn't use slide ${i + 1}: ${detail || state.toLowerCase()}`);
    if (state !== "FINISHED") {
      if (Date.now() - p.stepAt.getTime() > 45 * MIN) return finish(p, "failed", `Instagram was still processing slide ${i + 1} after 45 minutes`);
      await move(p, { nextAt: later(15_000) });
      return;
    }
  }
  const containerId = await igCarousel(c.auth, c.account.remoteId, children, c.text, p.altered);
  await move(p, { containerId, attempts: 0, nextAt: later(5_000) });
}

async function publishInstagram(p: Post, c: Context) {
  if (p.containerId!.startsWith(CAROUSEL)) return prepareCarousel(p, c);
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
  if (state === "error") return finish(p, "failed", `LinkedIn couldn't use the ${p.containerId!.startsWith("urn:li:document:") ? "document" : "video"}${detail ? `: ${detail}` : ""}`);
  const waited = Date.now() - p.stepAt.getTime();
  // Where LinkedIn won't say, a video or document gets two minutes to be processed.
  if (state === "working" || (state === "unknown" && /^urn:li:(video|document):/.test(p.containerId!) && waited < 2 * MIN)) {
    if (waited > 45 * MIN) return finish(p, "failed", `LinkedIn was still processing the ${p.containerId!.startsWith("urn:li:document:") ? "document" : "video"} after 45 minutes`);
    await move(p, { nextAt: later(15_000) });
    return;
  }
  if (!(await move(p, { status: "publishing", nextAt: later(LEASE_MS) }))) return;
  let urn: string;
  try {
    urn = await createPost(c.auth, c.account.remoteId, postText(p.platform, c.text, p.altered, "image"), p.containerId!, c.title);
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
  // The playlist comes after: the video is out either way, and a playlist that refuses it only leaves a note.
  const listed = p.playlistId ? await addToPlaylist(c.auth, p.playlistId, id).then(() => null, (e: unknown) => `The video is out, but YouTube didn't add it to the playlist: ${reason(e)}`) : null;
  await published(p, id, url, [note, listed].filter(Boolean).join(" ") || null);
}

const PUBLISH = { instagram: publishInstagram, linkedin: publishLinkedIn, youtube: publishYouTube, youtube_shorts: publishYouTube };

async function confirmFacebook(p: Post, c: Context) {
  const { state, detail } = await fbVideoState(c.auth, p.remoteId!);
  if (state === "ready") return published(p, p.remoteId, `https://www.facebook.com/${p.remoteId}`);
  if (state === "error") return finish(p, "failed", `Facebook couldn't use the video: ${detail}`);
  if (Date.now() - p.stepAt.getTime() > 60 * MIN) return finish(p, "check", "Facebook took the video but was still processing it after an hour. Look at your Page.");
  await move(p, { nextAt: later(20_000) });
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

/** Instagram's story: frames made from the post's files, then published in order once they're all ready. */
async function shareStory(p: Post) {
  let c: Context;
  try {
    c = await contextOf(p);
  } catch (e) {
    return void (await move(p, { story: `failed: ${reason(e)}` }));
  }
  try {
    if (p.story === "pending") {
      const media = await postableMedia(c.userId, p.episodeId, p.platform, p.variant);
      const { files, skipped } = await storyFiles(p.id, media.items, p.altered);
      if (!files.length) return void (await move(p, { story: "failed: The story takes images and videos of 3–60 seconds, and this post has neither" }));
      const ids: string[] = [];
      for (const f of files) ids.push(await igStoryItem(c.auth, c.account.remoteId, f, p.altered));
      const note = skipped ? `${skipped} video${skipped === 1 ? " was" : "s were"} left out of the story (a story video is 3–60 seconds).` : null;
      await move(p, { story: `made:${ids.join(",")}`, error: note ? [p.error, note].filter(Boolean).join(" ") : p.error, attempts: 0, stepAt: new Date(), nextAt: later(10_000) });
      return;
    }
    const ids = p.story!.slice("made:".length).split(",").filter(Boolean);
    for (const [i, id] of ids.entries()) {
      const { state, detail } = await igContainerState(c.auth, id);
      if (state === "ERROR" || state === "EXPIRED") return void (await move(p, { story: `failed: Instagram couldn't use story frame ${i + 1}: ${detail || state.toLowerCase()}` }));
      if (state !== "FINISHED") {
        if (Date.now() - p.stepAt.getTime() > 30 * MIN) return void (await move(p, { story: "failed: Instagram was still preparing the story after 30 minutes" }));
        return void (await move(p, { nextAt: later(15_000) }));
      }
    }
    // Marked before publishing: if the worker stops in between, the story isn't shared twice.
    if (!(await move(p, { story: "failed: It isn't clear whether the story went out: look at your Instagram" }))) return;
    for (const id of ids) await igPublish(c.auth, c.account.remoteId, id);
    await move(p, { story: "done", nextAt: later(10_000) });
    console.info(`[social] post ${p.id} shared to the story (${ids.length} frame${ids.length === 1 ? "" : "s"})`);
  } catch (e) {
    if (e instanceof MetaError && e.badToken) await needsReconnect(c.account);
    console.error(`[social] story of post ${p.id} failed: ${reason(e)}`);
    // Before anything is made, a passing fault is tried again; after that the story is marked failed (or unclear).
    if (p.story === "pending" && !(e instanceof InputError) && !(e instanceof MetaError && !e.passing) && p.attempts + 1 < MAX_TRIES) {
      return void (await move(p, { attempts: p.attempts + 1, nextAt: later(backoff(p.attempts + 1)) }));
    }
    if (p.story === "pending" || p.story?.startsWith("made:")) await move(p, { story: `failed: The story didn't go out: ${reason(e)}` });
  } finally {
    if (p.story === "done" || p.story?.startsWith("failed")) {
      await dropCopies(p.id);
      if (p.story.startsWith("failed")) await notify(c.userId, { kind: "post", tone: "error", title: "Instagram story didn't go out", body: p.story.replace(/^failed: /, ""), link: `/calendar/episodes/${p.episodeId}`, key: `story:${p.id}` });
    }
  }
}

async function needsReconnect(a: SocialAccount) {
  await db().update(socialAccounts).set({ needsReconnect: true }).where(eq(socialAccounts.id, a.id));
  if (!a.needsReconnect) await notifyReconnect(a.id);
}

async function step(p: Post) {
  if (p.status === "published") {
    // After the post: the story first (it's what people see right away), then the first comment.
    if (p.story === "pending" || p.story?.startsWith("made:")) return shareStory(p);
    return firstComment(p);
  }
  // Claimed again while publishing: the worker stopped during the call. Instagram and YouTube can be asked, below.
  if (p.status === "publishing" && !canLook(p.platform)) return finish(p, "check", `Gen stopped while posting. Look at your ${SOCIAL[p.platform].account} before trying again.`);
  if (p.status === "scheduled" && Date.now() - p.scheduledAt.getTime() > LATE_MS) {
    return finish(p, "failed", "Gen wasn't running at its time, and it's now over 2 hours late. Pick a new time.");
  }
  let c: Context | undefined;
  try {
    c = await contextOf(p);
    if (p.status === "confirming") await confirmFacebook(p, c);
    else if (p.containerId && p.platform !== "facebook") await PUBLISH[p.platform](p, c);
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
