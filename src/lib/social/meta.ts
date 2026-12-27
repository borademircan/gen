import { createHmac } from "node:crypto";

// Meta's Graph API, only the calls posting needs. Checked against Meta's docs in December 2026 (v27.0).
// Instagram has two ways in, and neither needs a Facebook Page:
// - Unified login, the only one newer Meta apps get: a Facebook Login for Business configuration, on graph.facebook.com.
// - Instagram login, for older apps: a list of permissions, on graph.instagram.com.

const VERSION = "v27.0";
const FB = `https://graph.facebook.com/${VERSION}`;
const IG = `https://graph.instagram.com/${VERSION}`;

export const SCOPES = {
  instagram: ["instagram_business_basic", "instagram_business_content_publish", "instagram_business_manage_comments", "instagram_business_manage_insights"],
  facebook: ["pages_show_list", "pages_read_engagement", "pages_manage_posts", "pages_manage_engagement"],
};

/** Meta answered, and said no. (LinkedIn's own kind is in linkedin.ts.) */
export class MetaError extends Error {
  constructor(
    message: string,
    public code: number | null,
    public subcode: number | null,
    public status: number,
  ) {
    super(message);
  }
  /** The token no longer works: the person has to connect again. */
  get badToken() {
    return this.code === 190;
  }
  /** Refused before anything was made: too many calls. */
  get limited() {
    return [4, 17, 32, 341].includes(this.code ?? -1);
  }
  /** Worth trying again by itself: too many calls, or a passing fault on Meta's side. */
  get passing() {
    return this.status >= 500 || this.limited || [1, 2].includes(this.code ?? -1);
  }
}

/** No clear answer (a timeout, a dropped connection): the call may or may not have worked. */
export class NoAnswer extends Error {}

type Json = Record<string, unknown>;

/** Account ids can be longer than a JavaScript number holds exactly, so long numbers are read as text. */
export function parseMeta(text: string): Json | null {
  try {
    const v: unknown = JSON.parse(text.replace(/(:\s*)(\d{16,})(?=\s*[,}\]])/g, '$1"$2"'));
    return v && typeof v === "object" ? (v as Json) : null;
  } catch {
    return null;
  }
}

async function call(url: string, init: RequestInit = {}, timeoutMs = 60_000): Promise<Json> {
  let status: number;
  let text: string;
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    status = res.status;
    text = await res.text();
  } catch (e) {
    // The address can hold a secret, so only the reason is kept.
    const cause = (e as { cause?: { code?: string } })?.cause?.code;
    throw new NoAnswer(cause ?? (e instanceof Error ? e.name : "no answer"));
  }
  const body = parseMeta(text);
  const err = body?.error as { message?: string; error_user_msg?: string; code?: number; error_subcode?: number } | undefined;
  if (err && typeof err === "object") {
    throw new MetaError(err.error_user_msg || err.message || `HTTP ${status}`, err.code ?? null, err.error_subcode ?? null, status);
  }
  // Instagram's login answers in its own shape.
  if (body && typeof body.error_message === "string") throw new MetaError(body.error_message, typeof body.code === "number" ? body.code : null, null, status);
  if (!body) throw new NoAnswer(`HTTP ${status} with no readable answer`);
  if (status >= 400) throw new MetaError(`HTTP ${status}`, null, null, status);
  return body;
}

/** `appSecret`: signs each call on graph.facebook.com. An Instagram account has it only when it came in through Unified login. */
export type Auth = { token: string; appSecret?: string };

const igHost = (a: Auth) => (a.appSecret ? FB : IG);
const proofOf = (a: Auth): Record<string, string> => (a.appSecret ? { appsecret_proof: createHmac("sha256", a.appSecret).update(a.token).digest("hex") } : {});
const get = (url: string, params: Record<string, string>, a: Auth) =>
  call(`${url}?${new URLSearchParams({ ...params, ...proofOf(a) })}`, { headers: { authorization: `Bearer ${a.token}` } });
const post = (url: string, params: Record<string, string>, a: Auth, timeoutMs?: number) =>
  call(url, { method: "POST", headers: { authorization: `Bearer ${a.token}` }, body: new URLSearchParams({ ...params, ...proofOf(a) }) }, timeoutMs);

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
function idOf(body: Json, field = "id"): string {
  const id = str(body[field]);
  // It said yes without saying to what: treat it as unclear rather than as a failure.
  if (!id) throw new NoAnswer(`no ${field} in the answer`);
  return id;
}
/** Some Instagram answers come wrapped as { data: [ … ] }. */
const unwrap = (b: Json): Json => (Array.isArray(b.data) && b.data[0] && typeof b.data[0] === "object" ? (b.data[0] as Json) : b);
const until = (expiresIn: unknown): Date | null => (Number(expiresIn) > 0 ? new Date(Date.now() + Number(expiresIn) * 1000) : null);

/** `configId`: a Facebook Login for Business configuration, which business apps use in place of a list of permissions. */
export type App = { id: string; secret: string; configId?: string };
export type Connected = { remoteId: string; name: string; token: string; expiresAt: Date | null };

export function loginUrl(platform: "instagram" | "facebook", app: App, redirectUri: string, state: string): string {
  const q = new URLSearchParams({ client_id: app.id, redirect_uri: redirectUri, response_type: "code", ...(app.configId ? { config_id: app.configId } : { scope: SCOPES[platform].join(",") }), state });
  return platform === "instagram" && !app.configId ? `https://www.instagram.com/oauth/authorize?${q}` : `https://www.facebook.com/${VERSION}/dialog/oauth?${q}`;
}

/** Swaps Unified login's one-time code for a token, and names the Instagram accounts it covers. */
async function connectUnified(app: App, redirectUri: string, code: string): Promise<Connected[]> {
  const swap = (extra: Record<string, string>) => call(`${FB}/oauth/access_token?${new URLSearchParams({ client_id: app.id, client_secret: app.secret, code, ...extra })}`);
  // Meta's Unified login page leaves the redirect address out; its general login page requires it. A refusal over it gets the other form.
  const r = await swap({ redirect_uri: redirectUri }).catch((e: unknown) => {
    if (e instanceof MetaError && /redirect_uri/i.test(e.message)) return swap({});
    throw e;
  });
  const token = idOf(r, "access_token");
  const list = (await get(`${FB}/me/assigned_instagram_accounts`, { fields: "id,username" }, { token, appSecret: app.secret })).data;
  return (Array.isArray(list) ? (list as Json[]) : []).map((a) => ({ remoteId: idOf(a), name: `@${str(a.username)}`, token, expiresAt: until(r.expires_in) }));
}

/** Swaps Instagram's one-time code for a 60-day token, and names the account. */
export async function connectInstagram(app: App, redirectUri: string, code: string): Promise<Connected[]> {
  if (app.configId) return connectUnified(app, redirectUri, code);
  const short = unwrap(
    await call("https://api.instagram.com/oauth/access_token", {
      method: "POST",
      body: new URLSearchParams({ client_id: app.id, client_secret: app.secret, grant_type: "authorization_code", redirect_uri: redirectUri, code }),
    }),
  );
  const granted = Array.isArray(short.permissions) ? short.permissions.map(str) : str(short.permissions).split(",");
  if (!granted.map((x) => x.trim()).includes("instagram_business_content_publish")) throw new MetaError("Permission to publish wasn't given. Connect again and leave every permission on.", 10, null, 403);
  const long = await call(`https://graph.instagram.com/access_token?${new URLSearchParams({ grant_type: "ig_exchange_token", client_secret: app.secret, access_token: str(short.access_token) })}`);
  const token = str(long.access_token);
  const me = unwrap(await get(`${IG}/me`, { fields: "user_id,username" }, { token }));
  return [{ remoteId: idOf(me, "user_id"), name: `@${str(me.username)}`, token, expiresAt: until(long.expires_in) }];
}

/** Another 60 days on an Instagram token that is at least a day old and still works. */
export async function renewInstagram(token: string): Promise<{ token: string; expiresAt: Date | null }> {
  const r = await call(`https://graph.instagram.com/refresh_access_token?${new URLSearchParams({ grant_type: "ig_refresh_token", access_token: token })}`);
  return { token: idOf(r, "access_token"), expiresAt: until(r.expires_in) };
}

/** Swaps Facebook's one-time code for the tokens of the Pages the person picked. Those have no end date. */
export async function connectFacebook(app: App, redirectUri: string, code: string): Promise<Connected[]> {
  const token = (q: Record<string, string>) => call(`${FB}/oauth/access_token?${new URLSearchParams({ client_id: app.id, client_secret: app.secret, ...q })}`).then((r) => idOf(r, "access_token"));
  const long = await token({ grant_type: "fb_exchange_token", fb_exchange_token: await token({ redirect_uri: redirectUri, code }) });
  const auth = { token: long, appSecret: app.secret };
  const perms = (await get(`${FB}/me/permissions`, {}, auth)).data as { permission?: string; status?: string }[] | undefined;
  if (!perms?.some((p) => p.permission === "pages_manage_posts" && p.status === "granted")) throw new MetaError("Permission to post to your Page wasn't given. Connect again and leave every permission on.", 10, null, 403);
  const pages = ((await get(`${FB}/me/accounts`, { fields: "id,name,access_token,tasks", limit: "100" }, auth)).data ?? []) as { id?: unknown; name?: unknown; access_token?: unknown; tasks?: string[] }[];
  return pages
    .filter((p) => p.access_token && (!p.tasks || p.tasks.includes("CREATE_CONTENT")))
    .map((p) => ({ remoteId: str(p.id), name: str(p.name), token: str(p.access_token), expiresAt: null }));
}

// ---------- Instagram: make a container, wait until it's ready, publish it ----------

export type OutFile = { type: "image" | "video"; url: string; coverUrl?: string };

/**
 * Makes an Instagram container. `ai`: is_ai_generated, Instagram's own "AI info" label (June 2026; any container but a
 * carousel's files). Its docs don't say it's taken on every kind (a story), so a refusal naming it is tried once without.
 */
async function igMedia(a: Auth, igId: string, params: Record<string, string>, ai: boolean): Promise<string> {
  const make = (extra: Record<string, string>) => post(`${igHost(a)}/${igId}/media`, { ...params, ...extra }, a).then((r) => idOf(r));
  if (!ai) return make({});
  return make({ is_ai_generated: "true" }).catch((e: unknown) => {
    if (e instanceof MetaError && /is_ai_generated/i.test(e.message)) return make({});
    throw e;
  });
}

/**
 * Nothing is public yet after this: Instagram only fetches and prepares the file. `trial`: a trial reel
 * (trial_params, graduation_strategy MANUAL): shown to non-followers first, graduated by hand in the app.
 */
export async function igContainer(a: Auth, igId: string, file: OutFile, caption: string, ai = false, trial = false): Promise<string> {
  if (trial && file.type !== "video") throw new MetaError("A trial reel has to be a video", 100, null, 400);
  const media: Record<string, string> = file.type === "video" ? { media_type: "REELS", video_url: file.url, ...(file.coverUrl ? { cover_url: file.coverUrl } : {}) } : { image_url: file.url };
  return igMedia(a, igId, { ...media, caption, ...(trial ? { trial_params: JSON.stringify({ graduation_strategy: "MANUAL" }) } : {}) }, ai);
}

/** One file of a carousel: prepared like any other, posted only as part of the carousel. */
export async function igCarouselItem(a: Auth, igId: string, file: OutFile): Promise<string> {
  const media: Record<string, string> = file.type === "video" ? { media_type: "VIDEO", video_url: file.url } : { image_url: file.url };
  return idOf(await post(`${igHost(a)}/${igId}/media`, { ...media, is_carousel_item: "true" }, a));
}

/** One story frame: an image or a video up to 60 seconds. Shown only once published. */
export async function igStoryItem(a: Auth, igId: string, file: OutFile, ai = false): Promise<string> {
  const media: Record<string, string> = file.type === "video" ? { video_url: file.url } : { image_url: file.url };
  return igMedia(a, igId, { media_type: "STORIES", ...media }, ai);
}

/** The carousel itself, from its files' containers (all ready), in order. Still nothing public. */
export const igCarousel = (a: Auth, igId: string, children: string[], caption: string, ai = false) => igMedia(a, igId, { media_type: "CAROUSEL", children: children.join(","), caption }, ai);

export type ContainerState = "IN_PROGRESS" | "FINISHED" | "ERROR" | "EXPIRED" | "PUBLISHED";
export async function igContainerState(a: Auth, containerId: string): Promise<{ state: ContainerState; detail: string }> {
  const r = await get(`${igHost(a)}/${containerId}`, { fields: "status_code,status" }, a);
  return { state: str(r.status_code) as ContainerState, detail: str(r.status) };
}

export const igPublish = async (a: Auth, igId: string, containerId: string) => idOf(await post(`${igHost(a)}/${igId}/media_publish`, { creation_id: containerId }, a, 120_000));
export const igLink = async (a: Auth, mediaId: string) => str((await get(`${igHost(a)}/${mediaId}`, { fields: "permalink" }, a)).permalink) || null;

// ---------- Facebook Page: one call makes the post public ----------

export async function fbPhoto(a: Auth, pageId: string, url: string, caption: string): Promise<string> {
  const r = await post(`${FB}/${pageId}/photos`, { url, caption }, a, 120_000);
  return str(r.post_id) || idOf(r);
}
/** One photo of an album post, uploaded but not shown anywhere yet. */
export const fbUnpublishedPhoto = async (a: Auth, pageId: string, url: string) => idOf(await post(`${FB}/${pageId}/photos`, { url, published: "false" }, a, 120_000));

/** Makes a post with the photos uploaded above, in order. This is the call that makes it public. */
export async function fbAlbumPost(a: Auth, pageId: string, photoIds: string[], message: string): Promise<string> {
  const attached = Object.fromEntries(photoIds.map((id, i) => [`attached_media[${i}]`, JSON.stringify({ media_fbid: id })]));
  return idOf(await post(`${FB}/${pageId}/feed`, { message, ...attached }, a, 120_000));
}

/**
 * Marks a Page post (a photo or album post: post_id form) as made with AI. Meta lists is_ai_generated among the fields a
 * Page post can be changed in (v27.0) but no field to send it with, so it's set right after the post goes out.
 */
export const fbMarkAi = async (a: Auth, postId: string) => void (await post(`${FB}/${postId}`, { is_ai_generated: "true" }, a));

export const fbVideo = async (a: Auth, pageId: string, url: string, description: string) => idOf(await post(`${FB}/${pageId}/videos`, { file_url: url, description }, a, 5 * 60_000));

/** Facebook prepares a video after taking it: "ready" once people can see it. */
export async function fbVideoState(a: Auth, videoId: string): Promise<{ state: "ready" | "error" | "working"; detail: string }> {
  const s = (await get(`${FB}/${videoId}`, { fields: "status" }, a)).status as { video_status?: string; processing_phase?: { error?: { message?: string } } } | undefined;
  const v = s?.video_status ?? "";
  if (v === "ready") return { state: "ready", detail: "" };
  if (["error", "expired", "upload_failed"].includes(v)) return { state: "error", detail: s?.processing_phase?.error?.message ?? v };
  return { state: "working", detail: v };
}

/** A comment as the account itself, under its own post. */
export const comment = async (platform: "instagram" | "facebook", a: Auth, postId: string, message: string) => idOf(await post(`${platform === "instagram" ? igHost(a) : FB}/${postId}/comments`, { message }, a));

// ---------- Instagram: reading its numbers ----------

const num = (v: unknown): number | undefined => (typeof v === "number" || (typeof v === "string" && /^\d+$/.test(v)) ? Number(v) : undefined);

/** Totals for an account over a stretch of time, by metric name. Ones Instagram leaves out are missing. */
export async function igTotals(a: Auth, igId: string, metrics: string[], since: Date, until: Date): Promise<Record<string, number | undefined>> {
  const unix = (d: Date) => String(Math.floor(d.getTime() / 1000));
  const rows = (await get(`${igHost(a)}/${igId}/insights`, { metric: metrics.join(","), period: "day", metric_type: "total_value", since: unix(since), until: unix(until) }, a)).data;
  return Object.fromEntries((Array.isArray(rows) ? (rows as Json[]) : []).map((r) => [str(r.name), num((r.total_value as Json | undefined)?.value)]));
}

/** Who followed and who left in that time. Nothing when Instagram doesn't say (yet, or for a small account). */
export async function igFollows(a: Auth, igId: string, since: Date, until: Date): Promise<{ came?: number; left?: number }> {
  const unix = (d: Date) => String(Math.floor(d.getTime() / 1000));
  const rows = (await get(`${igHost(a)}/${igId}/insights`, { metric: "follows_and_unfollows", period: "day", metric_type: "total_value", breakdown: "follow_type", since: unix(since), until: unix(until) }, a)).data;
  const total = (Array.isArray(rows) ? (rows as Json[]) : [])[0]?.total_value as { breakdowns?: { results?: { dimension_values?: string[]; value?: unknown }[] }[] } | undefined;
  const of = (type: string) => num(total?.breakdowns?.[0]?.results?.find((r) => r.dimension_values?.[0] === type)?.value);
  return { came: of("FOLLOWER"), left: of("NON_FOLLOWER") };
}

export const igFollowers = async (a: Auth, igId: string) => num((await get(`${igHost(a)}/${igId}`, { fields: "followers_count" }, a)).followers_count);

export type IgPost = { id: string; caption: string; url: string | null; at: Date; kind: string; likes?: number; comments?: number };
/** The account's latest posts, newest first. */
export async function igPosts(a: Auth, igId: string, limit: number): Promise<IgPost[]> {
  const rows = (await get(`${igHost(a)}/${igId}/media`, { fields: "id,caption,permalink,timestamp,media_type,media_product_type,like_count,comments_count", limit: String(limit) }, a)).data;
  return (Array.isArray(rows) ? (rows as Json[]) : []).map((r) => ({
    id: idOf(r),
    caption: str(r.caption),
    url: str(r.permalink) || null,
    at: new Date(str(r.timestamp).replace(/([+-]\d{2})(\d{2})$/, "$1:$2")),
    kind: r.media_product_type === "REELS" ? "Reel" : r.media_type === "CAROUSEL_ALBUM" ? "Carousel" : r.media_type === "VIDEO" ? "Video" : "Image",
    likes: num(r.like_count),
    comments: num(r.comments_count),
  }));
}

/**
 * A post's numbers, refused ones left out: the usual ones in one call (asked again one by one if Instagram
 * refuses the call, as it does when one doesn't apply to this kind of post), then each extra on its own
 * (reels_skip_rate is Reels only; reposts isn't offered with Instagram Login). A bad sign-in still throws.
 */
export async function igPostStatsEach(a: Auth, mediaId: string, metrics: string[], extras: string[] = []): Promise<Record<string, number | undefined>> {
  const one = (names: string[]) =>
    igPostStats(a, mediaId, names).catch((e: unknown) => {
      if (e instanceof MetaError && !e.badToken) return {} as Record<string, number | undefined>;
      throw e;
    });
  let got: Record<string, number | undefined>;
  try {
    got = metrics.length ? await igPostStats(a, mediaId, metrics) : {};
  } catch (e) {
    if (!(e instanceof MetaError) || e.badToken) throw e;
    got = Object.assign({}, ...(await Promise.all(metrics.map((m) => one([m])))));
  }
  for (const m of extras) Object.assign(got, await one([m]));
  return got;
}

/** One post's numbers since it went out, by metric name. */
export async function igPostStats(a: Auth, mediaId: string, metrics: string[]): Promise<Record<string, number | undefined>> {
  const rows = (await get(`${igHost(a)}/${mediaId}/insights`, { metric: metrics.join(",") }, a)).data;
  return Object.fromEntries((Array.isArray(rows) ? (rows as Json[]) : []).map((r) => [str(r.name), num((r.values as Json[] | undefined)?.[0]?.value) ?? num((r.total_value as Json | undefined)?.value)]));
}
