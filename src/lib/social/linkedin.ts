import type { Asset } from "@/db/schema";
import { readObject } from "@/lib/storage";
import { jpegBytes } from "./media";
import { MetaError, NoAnswer, type App, type Auth, type Connected } from "./meta";

// LinkedIn's API, only the calls posting to your own profile needs. Checked against LinkedIn's docs in
// December 2026. Unlike Meta it doesn't fetch files from here: they are uploaded to it.

/** LinkedIn drops each version about a year after it comes out: this one on 16 November 2027. */
const VERSION = "202611";
const API = "https://api.linkedin.com";
const SCOPES = ["openid", "profile", "w_member_social"];
/**
 * Post numbers (memberCreatorPostAnalytics): part of LinkedIn's Community Management API, which an app has
 * only once LinkedIn approves it. Asked for only when the app in Settings ends in ":analytics", because
 * asking for a permission the app doesn't have makes LinkedIn's sign-in fail.
 */
const ANALYTICS_SCOPE = "r_member_postAnalytics";
export const hasAnalytics = (app: App | null) => app?.configId === "analytics";
const PART_TIMEOUT_MS = 2 * 60_000;
/** For the whole upload. Shorter than the worker's hold on a post (runner.ts). */
const UPLOAD_MS = 8 * 60_000;

/** LinkedIn answered, and said no. */
export class LinkedInError extends MetaError {
  constructor(message: string, status: number) {
    super(message, null, null, status);
  }
  override get badToken() {
    return this.status === 401;
  }
  override get limited() {
    return this.status === 429;
  }
  override get passing() {
    return this.status >= 500 || this.limited;
  }
}

async function send(url: string, init: RequestInit, timeoutMs = 60_000): Promise<{ body: Record<string, unknown>; headers: Headers }> {
  let res: Response;
  let text: string;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    text = await res.text();
  } catch (e) {
    const cause = (e as { cause?: { code?: string } })?.cause?.code;
    throw new NoAnswer(cause ?? (e instanceof Error ? e.name : "no answer"));
  }
  let body: Record<string, unknown> = {};
  try {
    body = (JSON.parse(text) as Record<string, unknown>) ?? {};
  } catch {
    // Uploads and new posts answer without a body.
  }
  if (!res.ok) throw new LinkedInError(String(body.message ?? body.error_description ?? `HTTP ${res.status}`), res.status);
  return { body, headers: res.headers };
}

const rest = (a: Auth, path: string, body?: unknown) =>
  send(`${API}/rest/${path}`, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${a.token}`, "linkedin-version": VERSION, "x-restli-protocol-version": "2.0.0", ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

export const person = (id: string) => `urn:li:person:${id}`;

export const linkedinLogin = (app: App, redirectUri: string, state: string) =>
  `https://www.linkedin.com/oauth/v2/authorization?${new URLSearchParams({ response_type: "code", client_id: app.id, redirect_uri: redirectUri, state, scope: [...SCOPES, ...(hasAnalytics(app) ? [ANALYTICS_SCOPE] : [])].join(" ") }).toString().replaceAll("+", "%20")}`;

/** Swaps the one-time code for a 60-day token, and names the profile. */
export async function connectLinkedIn(app: App, redirectUri: string, code: string): Promise<Connected[]> {
  const { body: t } = await send("https://www.linkedin.com/oauth/v2/accessToken", {
    method: "POST",
    body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: app.id, client_secret: app.secret, redirect_uri: redirectUri }),
  });
  if (typeof t.access_token !== "string") throw new NoAnswer("no token in the answer");
  if (typeof t.scope === "string" && !t.scope.split(/[\s,]+/).includes("w_member_social")) throw new LinkedInError("Permission to post wasn't given. Connect again and allow it.", 403);
  const { body: me } = await send(`${API}/v2/userinfo`, { headers: { authorization: `Bearer ${t.access_token}` } });
  if (typeof me.sub !== "string") throw new NoAnswer("no profile id in the answer");
  return [{ remoteId: me.sub, name: String(me.name ?? "LinkedIn profile"), token: t.access_token, expiresAt: Number(t.expires_in) > 0 ? new Date(Date.now() + Number(t.expires_in) * 1000) : null }];
}

/** LinkedIn reads these characters as markup, and cuts the text at them. A # that starts a hashtag stays one. */
export const escapeText = (text: string) => text.replace(/[\\|{}@[\]()<>*_~]|#(?![\p{L}\p{N}])/gu, "\\$&");

type Part = { uploadUrl: string; firstByte: number; lastByte: number };

/** Uploads the file, and a video's thumbnail, and returns its id there. Nothing is public yet. The note says why the thumbnail was left out. */
export async function uploadMedia(a: Auth, personId: string, asset: Asset, cover: Asset | null = null, ai = false): Promise<{ id: string; note: string | null }> {
  const ends = Date.now() + UPLOAD_MS;
  const owner = person(personId);
  if (asset.type === "image") {
    const data = await jpegBytes(asset, ai);
    const { value } = (await rest(a, "images?action=initializeUpload", { initializeUploadRequest: { owner } })).body as { value?: { uploadUrl?: string; image?: string } };
    if (!value?.uploadUrl || !value.image) throw new NoAnswer("no upload address in the answer");
    // The token goes along, so only to LinkedIn itself.
    if (!/^https:\/\/([\w-]+\.)*linkedin\.com\//.test(value.uploadUrl)) throw new LinkedInError("The upload address isn't on linkedin.com", 400);
    await send(value.uploadUrl, { method: "PUT", headers: { authorization: `Bearer ${a.token}`, "content-type": "image/jpeg" }, body: new Uint8Array(data) }, PART_TIMEOUT_MS);
    return { id: value.image, note: null };
  }
  const data = await readObject(asset.storageKey);
  const start = async (uploadThumbnail: boolean) =>
    (await rest(a, "videos?action=initializeUpload", { initializeUploadRequest: { owner, fileSizeBytes: data.length, uploadCaptions: false, uploadThumbnail } })).body as {
      value?: { video?: string; uploadToken?: string; uploadInstructions?: Part[]; thumbnailUploadUrl?: string };
    };
  let { value } = await start(!!cover);
  let note: string | null = null;
  if (cover) {
    try {
      if (!value?.thumbnailUploadUrl) throw new NoAnswer("no upload address for it");
      await send(value.thumbnailUploadUrl, { method: "PUT", headers: { "content-type": "application/octet-stream", "media-type-family": "STILLIMAGE" }, body: new Uint8Array(await jpegBytes(cover, ai)) });
    } catch (e) {
      // LinkedIn doesn't say what a promised thumbnail that never comes does to the video, so start again without one.
      note = `LinkedIn didn't take the thumbnail, so it picks a frame itself: ${e instanceof Error ? e.message : "no answer"}`;
      ({ value } = await start(false));
    }
  }
  if (!value?.video || !value.uploadInstructions?.length) throw new NoAnswer("no upload address in the answer");
  const uploadedPartIds: string[] = [];
  for (const p of value.uploadInstructions) {
    if (Date.now() > ends) throw new NoAnswer("the upload took over 8 minutes");
    const { headers } = await send(p.uploadUrl, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: new Uint8Array(data.subarray(p.firstByte, p.lastByte + 1)) }, PART_TIMEOUT_MS);
    const etag = headers.get("etag");
    if (!etag) throw new NoAnswer("no receipt for a part of the video");
    uploadedPartIds.push(etag);
  }
  await rest(a, "videos?action=finalizeUpload", { finalizeUploadRequest: { video: value.video, uploadToken: value.uploadToken ?? "", uploadedPartIds } });
  return { id: value.video, note };
}

/** LinkedIn's limit for a document (its Documents API: 100 MB and 300 pages). */
export const MAX_DOCUMENT_BYTES = 100 * 1024 * 1024;

/** Uploads a PDF (a carousel's pages) as a document and returns its id there. Nothing is public yet. */
export async function uploadDocument(a: Auth, personId: string, pdf: Buffer): Promise<string> {
  if (pdf.length > MAX_DOCUMENT_BYTES) throw new LinkedInError(`The PDF is ${Math.ceil(pdf.length / 1024 / 1024)} MB; LinkedIn takes documents up to 100 MB. Use fewer pages or smaller images.`, 400);
  const { value } = (await rest(a, "documents?action=initializeUpload", { initializeUploadRequest: { owner: person(personId) } })).body as { value?: { uploadUrl?: string; document?: string } };
  if (!value?.uploadUrl || !value.document) throw new NoAnswer("no upload address in the answer");
  if (!/^https:\/\/([\w-]+\.)*linkedin\.com\//.test(value.uploadUrl)) throw new LinkedInError("The upload address isn't on linkedin.com", 400);
  await send(value.uploadUrl, { method: "PUT", headers: { authorization: `Bearer ${a.token}`, "content-type": "application/octet-stream" }, body: new Uint8Array(pdf) }, PART_TIMEOUT_MS);
  return value.document;
}

/** "unknown": LinkedIn doesn't let this permission look. It never does for images. */
export async function mediaState(a: Auth, urn: string): Promise<{ state: "ready" | "error" | "working" | "unknown"; detail: string }> {
  const kind = urn.startsWith("urn:li:video:") ? "videos" : urn.startsWith("urn:li:document:") ? "documents" : null;
  if (!kind) return { state: "unknown", detail: "" };
  try {
    const { body } = await rest(a, `${kind}/${encodeURIComponent(urn)}`);
    if (body.status === "AVAILABLE") return { state: "ready", detail: "" };
    if (body.status === "PROCESSING_FAILED") return { state: "error", detail: String(body.processingFailureReason ?? "") };
    return { state: "working", detail: "" };
  } catch (e) {
    if (e instanceof LinkedInError && e.status === 403) return { state: "unknown", detail: "" };
    throw e;
  }
}

/** Makes the post public and returns its id (a urn). A document needs a title (shown on it). */
export async function createPost(a: Auth, personId: string, text: string, mediaUrn: string, title?: string): Promise<string> {
  const { headers } = await rest(a, "posts", {
    author: person(personId),
    commentary: escapeText(text),
    visibility: "PUBLIC",
    distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
    content: { media: { id: mediaUrn, ...(mediaUrn.startsWith("urn:li:document:") ? { title: (title?.trim() || "Carousel").slice(0, 200) } : {}) } },
    lifecycleState: "PUBLISHED",
    isReshareDisabledByAuthor: false,
  });
  const id = headers.get("x-restli-id");
  if (!id) throw new NoAnswer("no post id in the answer");
  return id;
}

export const postUrl = (urn: string) => `https://www.linkedin.com/feed/update/${urn}/`;

export const commentOn = (a: Auth, personId: string, urn: string, text: string) =>
  rest(a, `socialActions/${encodeURIComponent(urn)}/comments`, { actor: person(personId), object: urn, message: { text } });

// ---------- Post numbers (Community Management API: memberCreatorPostAnalytics) ----------

/** Gen's number → LinkedIn's queryType. One call returns one number. */
export const LINKEDIN_METRICS: Record<string, string> = {
  views: "IMPRESSION",
  reached: "MEMBERS_REACHED",
  likes: "REACTION",
  comments: "COMMENT",
  shares: "RESHARE",
  saves: "POST_SAVE",
  sends: "POST_SEND",
  linkClicks: "LINK_CLICKS",
};

/** LinkedIn hasn't given Gen the analytics permission (the app isn't approved, or the profile wasn't connected again). */
export class NoAnalytics extends LinkedInError {}

/** The post as memberCreatorPostAnalytics names it: (share:urn%3Ali%3Ashare%3A…) or (ugc:urn%3Ali%3AugcPost%3A…). */
export function analyticsEntity(postUrn: string): string | null {
  const m = /^urn:li:(share|ugcPost):(\d+)$/.exec(postUrn);
  if (!m) return null;
  return `(${m[1] === "share" ? "share" : "ugc"}:${encodeURIComponent(postUrn)})`;
}

/**
 * One post's numbers over its lifetime, by Gen's metric key; one LinkedIn refuses is left out (missing),
 * the rest are kept. Throws NoAnalytics when the permission is missing altogether.
 */
export async function linkedinPostNumbers(a: Auth, postUrn: string): Promise<Record<string, number | undefined>> {
  const entity = analyticsEntity(postUrn);
  if (!entity) throw new LinkedInError(`LinkedIn's numbers aren't available for ${postUrn}`, 400);
  const out: Record<string, number | undefined> = {};
  let refusedAll = true;
  for (const [key, queryType] of Object.entries(LINKEDIN_METRICS)) {
    try {
      const { body } = await rest(a, `memberCreatorPostAnalytics?q=entity&entity=${entity}&queryType=${queryType}&aggregation=TOTAL`);
      const els = Array.isArray(body.elements) ? (body.elements as { count?: unknown; metricType?: unknown }[]) : [];
      // From version 202605 metricType is a plain string; it was an object before.
      const el = els.find((e) => (typeof e.metricType === "string" ? e.metricType : Object.values((e.metricType ?? {}) as Record<string, string>)[0]) === queryType) ?? els[0];
      // No count in the answer stays missing, never 0.
      out[key] = typeof el?.count === "number" ? el.count : undefined;
      refusedAll = false;
    } catch (e) {
      if (!(e instanceof LinkedInError)) throw e;
      if (e.status === 401) throw e;
      if (e.status !== 403) refusedAll = false;
    }
  }
  if (refusedAll) throw new NoAnalytics("LinkedIn hasn't allowed Gen to read post numbers: its app needs the Community Management API (and connect LinkedIn again)", 403);
  return out;
}
