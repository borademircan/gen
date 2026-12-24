import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";
import { publicUrl } from "@/lib/storage";

// Meta downloads a post's file itself, from an address that needs no sign-in. These links open one
// stored file for a short time: the address carries when it ends and a signature over both.

const TTL_MS = 2 * 60 * 60_000;
export const MEDIA_LINK_PATH = "/api/social/media/";

const sign = (key: string, until: number) => createHmac("sha256", env().SESSION_SECRET).update(`social-media\n${until}\n${key}`).digest("base64url");

/** Whether Meta can reach files here: a public https address, or files that are on S3 already. */
export const canServeMeta = () => env().STORAGE_DRIVER === "s3" || (env().APP_URL.startsWith("https://") && !/^https:\/\/(localhost|127\.|\[::1\])/.test(env().APP_URL));

export function mediaLink(key: string, now = Date.now()): string {
  if (env().STORAGE_DRIVER === "s3") return publicUrl(key);
  const until = now + TTL_MS;
  return `${env().APP_URL.replace(/\/$/, "")}${MEDIA_LINK_PATH}${until}/${sign(key, until)}/${key.split("/").map(encodeURIComponent).join("/")}`;
}

/** The storage key a link opens, or null when it has ended or was changed. */
export function openMediaLink(parts: string[], now = Date.now()): string | null {
  const [until, sig, ...rest] = parts;
  const key = rest.join("/");
  if (!/^\d+$/.test(until ?? "") || !sig || !key || Number(until) < now) return null;
  const want = Buffer.from(sign(key, Number(until)));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got) ? key : null;
}

// The link an agent sends LinkedIn's analytics export to. It opens nothing else, and only for one person.
const UPLOAD_TTL_MS = 15 * 60_000;
const signUpload = (userId: string, until: number) => createHmac("sha256", env().SESSION_SECRET).update(`social-analytics\n${until}\n${userId}`).digest("base64url");

export function analyticsUploadLink(userId: string, now = Date.now()): string {
  const until = now + UPLOAD_TTL_MS;
  return `${env().APP_URL.replace(/\/$/, "")}/api/social/analytics/${userId}.${until}.${signUpload(userId, until)}`;
}

/** Whose link this is, or null when it has ended or was changed. */
export function openAnalyticsLink(key: string, now = Date.now()): string | null {
  const [userId, until, sig] = key.split(".");
  if (!userId || !/^\d+$/.test(until ?? "") || !sig || Number(until) < now) return null;
  const want = Buffer.from(signUpload(userId, Number(until)));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got) ? userId : null;
}
