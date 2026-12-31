import { env } from "@/lib/env";
import { InputError } from "@/lib/generations";
import { MEDIA_LINK_PATH } from "./link";
import { MetaError, NoAnswer, type App, type Auth, type Connected } from "./meta";
import type { DayMetrics, PostMetrics } from "./shared";

// TikTok's API for Business (the Accounts API), only the calls posting to your own account and reading its numbers need. TikTok's docs
// can't be read without a browser, so this follows open-source clients of the same API (December 2026) and hasn't
// been run against a real app yet. TikTok downloads the video itself, only from an address it knows is yours.

const API = "https://business-api.tiktok.com/open_api/v1.3";
const SCOPES = ["user.info.basic", "user.info.username", "user.info.stats", "user.insights", "video.list", "video.insights", "video.publish"];
/** Renewed this long before it ends, so one step never outlives its token. */
const EARLY_MS = 15 * 60_000;

/** TikTok answered, and said no. Most refusals come with HTTP 200 and a code of their own. */
export class TikTokError extends MetaError {
  constructor(message: string, code: number | null, status: number) {
    super(message, code, null, status);
  }
  override get badToken() {
    return this.status === 401 || [40102, 40103, 40104, 40105, 40107].includes(this.code ?? 0);
  }
  override get limited() {
    return this.status === 429 || this.code === 40100;
  }
  override get passing() {
    return this.status >= 500 || this.limited || (this.code !== null && this.code >= 50000 && this.code < 60000);
  }
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

async function call(path: string, init: RequestInit): Promise<Json> {
  let status: number;
  let text: string;
  try {
    const res = await fetch(`${API}${path}`, { ...init, signal: AbortSignal.timeout(60_000) });
    status = res.status;
    text = await res.text();
  } catch (e) {
    // The address can hold the app's secret, so only the reason is kept.
    const cause = (e as { cause?: { code?: string } })?.cause?.code;
    throw new NoAnswer(cause ?? (e instanceof Error ? e.name : "no answer"));
  }
  let body: Json;
  try {
    body = obj(JSON.parse(text));
  } catch {
    throw new NoAnswer(`HTTP ${status} with no readable answer`);
  }
  const code = num(body.code) ?? null;
  if (status >= 400 || code) throw new TikTokError(str(body.message) || `HTTP ${status}`, code, status);
  if (code === null) throw new NoAnswer("an answer without a code");
  return obj(body.data);
}

const get = (path: string, params: Record<string, string>, a?: Auth) => call(`${path}?${new URLSearchParams(params)}`, { headers: a ? { "access-token": a.token } : {} });
const post = (path: string, body: unknown, a?: Auth) =>
  call(path, { method: "POST", headers: { "content-type": "application/json", ...(a ? { "access-token": a.token } : {}) }, body: JSON.stringify(body) });

// ---------- Signing in ----------

export const tiktokLogin = (app: App, redirectUri: string, state: string) =>
  `https://www.tiktok.com/v2/auth/authorize?${new URLSearchParams({ client_key: app.id, response_type: "code", scope: SCOPES.join(","), redirect_uri: redirectUri, state })}`;

/** What is kept of a sign-in: calls use `access`, which lasts a day; `refresh` makes the next one, and lasts a year. */
export type Tokens = { access: string; refresh: string; /** When `access` has to be renewed, in milliseconds. */ until: number };
export const readTokens = (kept: string) => JSON.parse(kept) as Tokens;
export const stale = (t: Tokens, now = Date.now()) => t.until <= now;

function tokensOf(data: Json): { tokens: Tokens; endsAt: Date | null } {
  const access = str(data.access_token);
  const refresh = str(data.refresh_token);
  if (!access || !refresh) throw new NoAnswer("no lasting token in the answer");
  const ends = num(data.refresh_token_expires_in);
  return { tokens: { access, refresh, until: Date.now() + (num(data.expires_in) ?? 0) * 1000 - EARLY_MS }, endsAt: ends ? new Date(Date.now() + ends * 1000) : null };
}

const appKeys = (app: App) => ({ client_id: app.id, client_secret: app.secret });

/** TikTok may give a new refresh token too, so the whole answer has to be kept. */
export const renewTikTok = async (app: App, refresh: string) => tokensOf(await post("/tt_user/oauth2/refresh_token/", { ...appKeys(app), grant_type: "refresh_token", refresh_token: refresh }));

/** Swaps the one-time code for a sign-in, and names the account. */
export async function connectTikTok(app: App, redirectUri: string, code: string): Promise<Connected[]> {
  const data = await post("/tt_user/oauth2/token/", { ...appKeys(app), grant_type: "authorization_code", auth_code: code, redirect_uri: redirectUri });
  const { tokens, endsAt } = tokensOf(data);
  const id = str(data.open_id);
  if (!id) throw new NoAnswer("no account in the answer");
  // TikTok lets the person turn off each permission.
  const given = str(data.scope).split(/[\s,]+/).filter(Boolean);
  if (given.length && SCOPES.some((s) => !given.includes(s))) throw new TikTokError("Not every permission was given. Connect again and leave all of them on.", null, 403);
  const me = await get("/business/get/", { business_id: id, fields: JSON.stringify(["username", "display_name"]) }, { token: tokens.access });
  return [{ remoteId: id, name: me.username ? `@${str(me.username)}` : str(me.display_name) || "TikTok account", token: JSON.stringify(tokens), expiresAt: endsAt }];
}

// ---------- The address videos are downloaded from ----------

// TikTok checks that an address is yours by looking for a small file under it, which Gen serves itself
// (app/api/social/media). A whole domain checked on TikTok's site counts as well.

type Property = { type: number; url: string; verified: boolean; fileName: string; signature: string };
const DOMAIN = 1;
const PREFIX = 2;
const property = (v: unknown): Property => {
  const p = obj(v);
  return { type: num(p.property_type) ?? 0, url: str(p.url), verified: p.property_status === 1, fileName: str(p.file_name), signature: str(p.signature) };
};
const properties = async (app: App) => list((await get("/business/property/list/", { app_id: app.id, secret: app.secret })).url_property_info_list).map(property);

export const mediaPrefix = () => `${env().APP_URL.replace(/\/$/, "")}${MEDIA_LINK_PATH}`;

/** Whether a checked address covers this one. */
export function covers(p: Pick<Property, "type" | "url" | "verified">, address: string): boolean {
  if (!p.verified || !p.url) return false;
  if (p.type === PREFIX) return address.startsWith(p.url);
  const host = new URL(address).hostname;
  const domain = p.url.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return p.type === DOMAIN && (host === domain || host.endsWith(`.${domain}`));
}

/** Has TikTok check Gen's address, unless it already did. */
export async function verifyAddress(app: App): Promise<void> {
  const prefix = mediaPrefix();
  const known = await properties(app);
  if (known.some((p) => covers(p, prefix))) return;
  const meta = { property_type: PREFIX, url: prefix };
  const keys = { app_id: app.id, secret: app.secret };
  if (!known.some((p) => p.type === PREFIX && p.url === prefix)) await post("/business/property/add/", { ...keys, url_property_meta: meta });
  const checked = property((await post("/business/property/verify/", { ...keys, url_property_meta: meta })).url_property_info);
  if (!checked.verified) throw new InputError(`TikTok couldn't check that ${prefix} is yours. Verify your domain for the app on business-api.tiktok.com, then try again.`);
}

const CHECK_FILE = /^[\w-]{1,100}\.(txt|html)$/;
const ASK_AGAIN_MS = 10_000;
let asked: { at: number; found: Promise<Property[]> } | null = null;
/** What TikTok expects in its check file, or null when the name isn't one. Asked at most every 10 seconds: anyone can open it. */
export async function checkFile(name: string, appOf: () => Promise<App | null>): Promise<string | null> {
  if (!CHECK_FILE.test(name)) return null;
  if (!asked || Date.now() - asked.at > ASK_AGAIN_MS) {
    const found = appOf().then((app) => (app ? properties(app) : [])).catch(() => []);
    asked = { at: Date.now(), found };
  }
  return (await asked.found).find((p) => p.fileName === name && p.url === mediaPrefix())?.signature || null;
}

// ---------- Posting ----------

/** What the account allows. Something it has turned off has to be sent as off. */
export async function postSettings(a: Auth, id: string) {
  const s = await get("/business/video/settings/", { business_id: id }, a);
  return {
    maxS: num(s.max_video_post_duration_sec),
    // Only a private account can't post for everyone.
    isPrivate: Array.isArray(s.privacy_level_options) && !s.privacy_level_options.includes("PUBLIC_TO_EVERYONE"),
    off: { disable_comment: s.comment_disabled === true, disable_duet: s.duet_disabled === true, disable_stitch: s.stitch_disabled === true },
  };
}

type Off = Awaited<ReturnType<typeof postSettings>>["off"];
/** Hands TikTok the video to publish, and returns the id to ask about it with. */
export async function publishVideo(a: Auth, id: string, v: { url: string; coverUrl?: string; caption: string; altered: boolean; off: Off }): Promise<string> {
  const data = await post(
    "/business/video/publish/",
    { business_id: id, video_url: v.url, ...(v.coverUrl ? { custom_thumbnail_url: v.coverUrl } : {}), post_info: { caption: v.caption, is_ai_generated: v.altered, ...v.off } },
    a,
  );
  const share = str(data.share_id);
  if (!share) throw new NoAnswer("no share_id in the answer");
  return share;
}

const REASONS: Record<string, string> = {
  file_format_check_failed: "it can't read the file's format",
  duration_check_failed: "the video's length isn't allowed",
  frame_rate_check_failed: "the frame rate has to be between 23 and 60",
  picture_size_check_failed: "the video has to be at least 360 pixels wide and tall",
  video_pull_failed: "it couldn't download the video from Gen",
  auth_removed: "Gen's access was taken away meanwhile",
  spam_risk_too_many_posts: "the account has made too many posts through apps in the last 24 hours",
  spam_risk_user_banned_from_posting: "the account isn't allowed to post now",
  spam_risk_text: "it sees the caption as spam",
  spam_risk: "it sees the post as spam",
};

export type Outcome = { state: "out" | "error" | "working"; detail: string; /** Can come some minutes after the post is out. */ postId: string | null };
export async function publishOutcome(a: Auth, id: string, share: string): Promise<Outcome> {
  const s = await get("/business/publish/status/", { business_id: id, publish_id: share }, a);
  const reason = str(s.reason);
  return {
    state: s.status === "PUBLISH_COMPLETE" ? "out" : s.status === "FAILED" ? "error" : "working",
    detail: REASONS[reason] ?? reason,
    postId: str(list(s.post_ids)[0]) || null,
  };
}

/** `name` is the account's, "@handle" when TikTok gave one. */
export const tiktokUrl = (name: string, postId: string) => (name.startsWith("@") ? `https://www.tiktok.com/${name}/video/${postId}` : null);

// ---------- Reading its numbers ----------

/** Each day's numbers, which TikTok has one or two days late, and the followers now. It goes back 60 days at most. */
export async function accountDays(a: Auth, id: string, from: string, to: string): Promise<{ followers?: number; days: { day: string; metrics: DayMetrics }[] }> {
  const fields = ["followers_count", "video_views", "profile_views", "likes", "comments", "shares", "daily_new_followers", "daily_lost_followers"];
  const data = await get("/business/get/", { business_id: id, start_date: from, end_date: to, fields: JSON.stringify(fields) }, a);
  return {
    followers: num(data.followers_count),
    days: list(data.metrics).flatMap((v) => {
      const m = obj(v);
      const parts = [num(m.likes), num(m.comments), num(m.shares)].filter((x) => x !== undefined);
      const metrics: DayMetrics = {
        views: num(m.video_views),
        profileViews: num(m.profile_views),
        interactions: parts.length ? parts.reduce((x, y) => x + y, 0) : undefined,
        newFollowers: num(m.daily_new_followers),
        lostFollowers: num(m.daily_lost_followers),
      };
      return str(m.date) ? [{ day: str(m.date), metrics }] : [];
    }),
  };
}

export type TikTokVideo = { id: string; url: string | null; title: string; at: Date; metrics: PostMetrics };

/** The account's latest videos, newest first. TikTok gives 20 at a time. */
export async function accountVideos(a: Auth, id: string, limit: number): Promise<TikTokVideo[]> {
  const fields = JSON.stringify(["item_id", "create_time", "caption", "share_url", "video_views", "reach", "likes", "comments", "shares", "favorites", "average_time_watched"]);
  const found: TikTokVideo[] = [];
  let cursor: number | undefined;
  while (found.length < limit) {
    const page = await get("/business/video/list/", { business_id: id, fields, max_count: "20", ...(cursor ? { cursor: String(cursor) } : {}) }, a);
    for (const item of list(page.videos)) {
      const v = obj(item);
      const at = Number(v.create_time) * 1000;
      if (!str(v.item_id) || !at) continue;
      const watch = num(v.average_time_watched);
      found.push({
        id: str(v.item_id),
        url: str(v.share_url) || null,
        title: str(v.caption).split("\n")[0].slice(0, 200),
        at: new Date(at),
        metrics: { views: num(v.video_views), reached: num(v.reach), likes: num(v.likes), comments: num(v.comments), shares: num(v.shares), saves: num(v.favorites), avgWatchS: watch === undefined ? undefined : Math.round(watch * 10) / 10 },
      });
    }
    const next = num(page.cursor);
    if (page.has_more !== true || !next || next === cursor) break;
    cursor = next;
  }
  return found.slice(0, limit);
}
