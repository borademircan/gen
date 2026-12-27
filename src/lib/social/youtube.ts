import sharp from "sharp";
import type { Asset } from "@/db/schema";
import { readObject } from "@/lib/storage";
import { MetaError, NoAnswer, type App, type Auth, type Connected } from "./meta";
import type { DayMetrics } from "./shared";

// YouTube's API, only the calls posting to your own channel and reading its numbers need. Checked against
// Google's docs in December 2026. A video is uploaded as private, and made public only once YouTube has
// processed it: until then nothing shows, and making it public twice does no harm.

const API = "https://www.googleapis.com/youtube/v3";
const UPLOAD = "https://www.googleapis.com/upload/youtube/v3";
const REPORTS = "https://youtubeanalytics.googleapis.com/v2/reports";
/** force-ssl is the only one that may comment; it also covers uploading and publishing. */
const MANAGE = "https://www.googleapis.com/auth/youtube.force-ssl";
const SCOPES = [MANAGE, "https://www.googleapis.com/auth/youtube.readonly", "https://www.googleapis.com/auth/yt-analytics.readonly"];
/** A multiple of 256 KB, as Google asks. */
const CHUNK = 16 * 1024 * 1024;
const CHUNK_TIMEOUT_MS = 2 * 60_000;
/** For the whole upload. With the last chunk's time, shorter than the worker's hold on a post (runner.ts). */
const UPLOAD_MS = 7 * 60_000;

/** Google answered, and said no. */
export class YouTubeError extends MetaError {
  constructor(
    message: string,
    status: number,
    public reason = "",
  ) {
    super(message, null, null, status);
  }
  override get badToken() {
    return this.status === 401 || this.reason === "invalid_grant";
  }
  override get limited() {
    return this.status === 429 || ["quotaExceeded", "rateLimitExceeded", "userRateLimitExceeded"].includes(this.reason);
  }
  override get passing() {
    return this.status >= 500 || this.limited;
  }
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});
const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown): number | undefined => (typeof v === "number" || (typeof v === "string" && /^\d+$/.test(v)) ? Number(v) : undefined);

async function send(url: string, init: RequestInit, timeoutMs = 60_000): Promise<{ status: number; body: Json; headers: Headers }> {
  let res: Response;
  let text: string;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    text = await res.text();
  } catch (e) {
    const cause = (e as { cause?: { code?: string } })?.cause?.code;
    throw new NoAnswer(cause ?? (e instanceof Error ? e.name : "no answer"));
  }
  let body: Json = {};
  try {
    body = obj(JSON.parse(text));
  } catch {
    // Part of an upload is answered without a body.
  }
  // 308: a part of an upload arrived, more is expected.
  if (!res.ok && res.status !== 308) {
    const err = obj(body.error);
    const message = str(err.message) || str(body.error_description) || str(body.error) || `HTTP ${res.status}`;
    throw new YouTubeError(message.replace(/<[^>]*>/g, ""), res.status, str(list(err.errors)[0]?.reason) || str(body.error));
  }
  return { status: res.status, body, headers: res.headers };
}

const get = async (a: Auth, url: string, params: Record<string, string>) => (await send(`${url}?${new URLSearchParams(params)}`, { headers: { authorization: `Bearer ${a.token}` } })).body;
const write = async (a: Auth, method: "POST" | "PUT", url: string, body: unknown) =>
  (await send(url, { method, headers: { authorization: `Bearer ${a.token}`, "content-type": "application/json; charset=UTF-8" }, body: JSON.stringify(body) })).body;

// ---------- Signing in ----------

export const youtubeLogin = (app: App, redirectUri: string, state: string) =>
  `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ response_type: "code", client_id: app.id, redirect_uri: redirectUri, state, scope: SCOPES.join(" "), access_type: "offline", prompt: "consent" })}`;

const tokenCall = async (app: App, params: Record<string, string>) =>
  (await send("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({ client_id: app.id, client_secret: app.secret, ...params }) })).body;

/** Swaps the one-time code for a lasting token, and names the channel picked in Google's window. */
export async function connectYouTube(app: App, redirectUri: string, code: string): Promise<Connected[]> {
  const t = await tokenCall(app, { grant_type: "authorization_code", code, redirect_uri: redirectUri });
  const access = str(t.access_token);
  const lasting = str(t.refresh_token);
  if (!access || !lasting) throw new NoAnswer("no lasting token in the answer");
  // Google lets the person untick each permission.
  const given = str(t.scope).split(" ");
  if (SCOPES.some((s) => !given.includes(s))) throw new YouTubeError("Not every permission was given. Connect again and tick all of them.", 403);
  const channels = list((await get({ token: access }, `${API}/channels`, { part: "snippet", mine: "true" })).items);
  const ends = num(t.refresh_token_expires_in);
  return channels.map((c) => ({ remoteId: str(c.id), name: str(obj(c.snippet).title) || "YouTube channel", token: lasting, expiresAt: ends ? new Date(Date.now() + ends * 1000) : null }));
}

const fresh = new Map<string, { token: string; until: number }>();
/** Google's tokens for calls last an hour; they are made from the lasting one. */
export async function accessToken(app: App, lasting: string): Promise<string> {
  const known = fresh.get(lasting);
  if (known && known.until > Date.now()) return known.token;
  const t = await tokenCall(app, { grant_type: "refresh_token", refresh_token: lasting });
  const token = str(t.access_token);
  if (!token) throw new NoAnswer("no token in the answer");
  // Dropped 15 minutes early, so one step never outlives its token.
  fresh.set(lasting, { token, until: Date.now() + ((num(t.expires_in) ?? 0) - 15 * 60) * 1000 });
  return token;
}

// ---------- Posting ----------

/** Tags as YouTube takes them. */
const tagsOf = (text: string) => text.split(",").map((t) => t.trim().replace(/^#/, "")).filter(Boolean);

/** Uploads the video as private and returns its id. */
export async function uploadVideo(a: Auth, asset: Asset, v: { title: string; description: string; tags: string; altered: boolean }): Promise<string> {
  const ends = Date.now() + UPLOAD_MS;
  const data = await readObject(asset.storageKey);
  const total = data.length;
  const { headers } = await send(`${UPLOAD}/videos?uploadType=resumable&part=snippet,status`, {
    method: "POST",
    headers: { authorization: `Bearer ${a.token}`, "content-type": "application/json; charset=UTF-8", "x-upload-content-length": String(total), "x-upload-content-type": asset.contentType },
    body: JSON.stringify({ snippet: { title: v.title, description: v.description, tags: tagsOf(v.tags) }, status: { privacyStatus: "private", containsSyntheticMedia: v.altered } }),
  });
  const session = headers.get("location") ?? "";
  // The token goes along, so only to Google itself.
  if (!/^https:\/\/([\w-]+\.)*googleapis\.com\//.test(session)) throw new NoAnswer("no upload address in the answer");
  let from = 0;
  let misses = 0;
  // After a part without a clear answer, Google is asked how much it has: the whole video may already be there.
  let ask = false;
  for (;;) {
    if (Date.now() > ends) throw new NoAnswer("the upload took over 7 minutes");
    const to = Math.min(from + CHUNK, total);
    try {
      const r = await send(
        session,
        { method: "PUT", headers: { authorization: `Bearer ${a.token}`, "content-range": ask ? `bytes */${total}` : `bytes ${from}-${to - 1}/${total}` }, ...(ask ? {} : { body: new Uint8Array(data.subarray(from, to)) }) },
        CHUNK_TIMEOUT_MS,
      );
      if (r.status !== 308) {
        const id = str(r.body.id);
        if (!id) throw new YouTubeError("YouTube took the video but gave no id. Look for a private video on your channel.", 400);
        return id;
      }
      const got = /-(\d+)$/.exec(r.headers.get("range") ?? "");
      const next = got ? Number(got[1]) + 1 : 0;
      if (next > from) misses = 0;
      else if (!ask && ++misses > 4) throw new NoAnswer("the upload didn't move forward");
      from = next;
      ask = false;
    } catch (e) {
      if (!(e instanceof NoAnswer) && !(e instanceof YouTubeError && e.passing)) throw e;
      if (++misses > 4) throw e;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** misses));
      ask = true;
    }
  }
}

/** YouTube resets these when a status is written without them, so they are sent back as they were. */
const KEEP = ["embeddable", "license", "publicStatsViewable"];

export type VideoState = { state: "ready" | "public" | "working" | "error"; detail: string; settings: Json };
export async function videoState(a: Auth, id: string): Promise<VideoState> {
  const video = list((await get(a, `${API}/videos`, { part: "status,processingDetails", id })).items)[0];
  if (!video) return { state: "error", detail: "it's no longer on the channel", settings: {} };
  const s = obj(video.status);
  const settings = Object.fromEntries(KEEP.flatMap((k) => (s[k] === undefined ? [] : [[k, s[k]]])));
  const as = (state: VideoState["state"], detail = "") => ({ state, detail, settings });
  if (["failed", "rejected", "deleted"].includes(str(s.uploadStatus))) return as("error", str(s.failureReason) || str(s.rejectionReason) || str(s.uploadStatus));
  if (s.privacyStatus === "public") return as("public");
  const processing = str(obj(video.processingDetails).processingStatus);
  if (processing === "failed" || processing === "terminated") return as("error", str(obj(video.processingDetails).processingFailureReason) || "processing failed");
  return as(processing === "succeeded" || (!processing && s.uploadStatus === "processed") ? "ready" : "working");
}

export async function makePublic(a: Auth, id: string, settings: Json): Promise<void> {
  const body = await write(a, "PUT", `${API}/videos?part=status`, { id, status: { ...settings, privacyStatus: "public" } });
  if (obj(body.status).privacyStatus !== "public") throw new YouTubeError("YouTube kept the video private", 403);
}

export async function setThumbnail(a: Auth, id: string, image: Asset): Promise<void> {
  const jpeg = await sharp(await readObject(image.storageKey)).rotate().resize({ width: 1280, height: 1280, fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).toColourspace("srgb").jpeg({ quality: 88 }).toBuffer();
  await send(`${UPLOAD}/thumbnails/set?${new URLSearchParams({ videoId: id, uploadType: "media" })}`, { method: "POST", headers: { authorization: `Bearer ${a.token}`, "content-type": "image/jpeg" }, body: new Uint8Array(jpeg) });
}

// ---------- Playlists ----------

export type Playlist = { id: string; title: string; count: number; privacy: string };

/** The channel's own playlists, newest first (up to 200). */
export async function listPlaylists(a: Auth): Promise<Playlist[]> {
  const out: Playlist[] = [];
  let pageToken = "";
  for (let page = 0; page < 4; page++) {
    const body = await get(a, `${API}/playlists`, { part: "snippet,contentDetails,status", mine: "true", maxResults: "50", ...(pageToken ? { pageToken } : {}) });
    for (const p of list(body.items)) out.push({ id: str(p.id), title: str(obj(p.snippet).title) || "Untitled playlist", count: num(obj(p.contentDetails).itemCount) ?? 0, privacy: str(obj(p.status).privacyStatus) });
    pageToken = str(body.nextPageToken);
    if (!pageToken) break;
  }
  return out.filter((p) => p.id);
}

/** Makes a new playlist on the channel and returns it. */
export async function createPlaylist(a: Auth, title: string, privacy: "public" | "unlisted" | "private" = "public"): Promise<Playlist> {
  const body = await write(a, "POST", `${API}/playlists?part=snippet,status`, { snippet: { title }, status: { privacyStatus: privacy } });
  const id = str(body.id);
  if (!id) throw new NoAnswer("no playlist id in the answer");
  return { id, title: str(obj(body.snippet).title) || title, count: 0, privacy };
}

/** Adds a video to the end of a playlist. */
export const addToPlaylist = (a: Auth, playlistId: string, videoId: string) =>
  write(a, "POST", `${API}/playlistItems?part=snippet`, { snippet: { playlistId, resourceId: { kind: "youtube#video", videoId } } });

export const videoUrl = (id: string, short: boolean) => (short ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`);

export const commentOnVideo = (a: Auth, channelId: string, videoId: string, text: string) =>
  write(a, "POST", `${API}/commentThreads?part=snippet`, { snippet: { channelId, videoId, topLevelComment: { snippet: { textOriginal: text } } } });

// ---------- Reading its numbers ----------

async function report(a: Auth, params: Record<string, string>): Promise<Record<string, unknown>[]> {
  const body = await get(a, REPORTS, { ids: "channel==MINE", ...params });
  const names = list(body.columnHeaders).map((h) => str(h.name));
  return (Array.isArray(body.rows) ? (body.rows as unknown[][]) : []).map((r) => Object.fromEntries(names.map((n, i) => [n, r[i]])));
}

/** Each day's numbers. YouTube leaves out the most recent days until they're counted. */
export async function channelDays(a: Auth, from: string, to: string): Promise<{ day: string; metrics: DayMetrics }[]> {
  const rows = await report(a, { startDate: from, endDate: to, dimensions: "day", sort: "day", metrics: "views,likes,comments,shares,subscribersGained,subscribersLost,estimatedMinutesWatched" });
  return rows.map((r) => ({
    day: str(r.day),
    metrics: { views: num(r.views), interactions: (num(r.likes) ?? 0) + (num(r.comments) ?? 0) + (num(r.shares) ?? 0), newFollowers: num(r.subscribersGained), lostFollowers: num(r.subscribersLost), watchMin: num(r.estimatedMinutesWatched) },
  }));
}

export type ChannelVideo = { id: string; title: string; at: Date; views?: number; likes?: number; comments?: number; shares?: number; avgWatchS?: number; /** Views the report by day doesn't have yet. */ late: number };

/** The channel's subscribers and its latest public videos (up to 50), newest first. */
export async function channelVideos(a: Auth, channelId: string, today: string): Promise<{ subscribers?: number; videos: ChannelVideo[] }> {
  const channel = list((await get(a, `${API}/channels`, { part: "statistics,contentDetails", id: channelId })).items)[0] ?? {};
  const subscribers = num(obj(channel.statistics).subscriberCount);
  const uploads = str(obj(obj(channel.contentDetails).relatedPlaylists).uploads);
  // A channel without videos has no list of uploads yet.
  const items = uploads
    ? list(
        (
          await get(a, `${API}/playlistItems`, { part: "contentDetails", playlistId: uploads, maxResults: "50" }).catch((e: unknown) => {
            if (e instanceof YouTubeError && e.status === 404) return {} as Json;
            throw e;
          })
        ).items,
      )
    : [];
  const ids = items.map((i) => str(obj(i.contentDetails).videoId)).filter(Boolean);
  if (!ids.length) return { subscribers, videos: [] };
  const [videos, watched] = await Promise.all([
    get(a, `${API}/videos`, { part: "snippet,statistics,status", id: ids.join(","), maxResults: "50" }),
    report(a, { startDate: "2006-01-01", endDate: today, dimensions: "video", filters: `video==${ids.join(",")}`, metrics: "views,shares,averageViewDuration", sort: "-views", maxResults: "200" }),
  ]);
  const more = new Map(watched.map((r) => [str(r.video), r]));
  return {
    subscribers,
    videos: list(videos.items)
      .filter((v) => obj(v.status).privacyStatus === "public")
      .map((v) => {
        const s = obj(v.statistics);
        const r = more.get(str(v.id));
        return { id: str(v.id), title: str(obj(v.snippet).title), at: new Date(str(obj(v.snippet).publishedAt)), views: num(s.viewCount), likes: num(s.likeCount), comments: num(s.commentCount), shares: num(r?.shares), avgWatchS: num(r?.averageViewDuration), late: Math.max(0, (num(s.viewCount) ?? 0) - (num(r?.views) ?? 0)) };
      }),
  };
}
