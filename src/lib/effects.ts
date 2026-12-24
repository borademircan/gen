import { like } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { audioDurationSeconds, sniffAudio } from "@/lib/audio";
import { EFFECT_LICENSES, effectCredit, effectFromKey, effectKey, effectKeyPrefix, effectTitle, licenseName, type EffectInfo, type EffectLicense } from "@/lib/effect-key";
import { InputError } from "@/lib/generations";
import { refreshSecrets, secret } from "@/lib/secrets";
import { publicUrl, putObject } from "@/lib/storage";
import type { SoundItem } from "@/lib/studio";

// Sound effects from Freesound, found through Openverse (Pexels and Pixabay have no audio in their
// APIs, and Freesound's own API is free for non-commercial use only). Only sounds whose licence
// allows commercial use and editing are offered; CC BY ones carry the credit they need. Picking one
// copies it into the library, so renders never depend on the source later.

const API = "https://api.openverse.org/v1";
/** The only place files are downloaded from. */
const FILE_HOST = "cdn.freesound.org";
const PAGE_SIZE = 20;
const MAX_PAGE = 10;
const MAX_SECONDS = 300;
const MAX_BYTES = 20 * 1024 * 1024;

export type EffectItem = {
  id: string;
  title: string;
  creator: string;
  license: string;
  /** The line to publish with the video; null when the licence doesn't ask for one. */
  credit: string | null;
  durationS: number;
  previewUrl: string;
  /** The sound's page on Freesound. */
  pageUrl: string;
};
export type EffectSearch = { items: EffectItem[]; more: boolean };

type OpenverseAudio = {
  id: string;
  title: string | null;
  creator: string | null;
  license: string;
  license_version: string | null;
  source: string;
  url: string;
  foreign_landing_url: string;
  duration: number | null;
};

type Token = { key: string; value: string; expires: number };
const g = globalThis as unknown as { __openverseToken?: Token; __effectSearches?: Map<string, { at: number; result: EffectSearch }> };

/** Asks for an access token with a "client_id:client_secret" key. */
export function openverseToken(key: string): Promise<Response> {
  const at = Math.max(0, key.indexOf(":"));
  const body = new URLSearchParams({ grant_type: "client_credentials", client_id: key.slice(0, at), client_secret: key.slice(at + 1) });
  return fetch(`${API}/auth_tokens/token/`, { method: "POST", body, signal: AbortSignal.timeout(15_000) });
}

/** The sign-in header for the saved key. Without a key, Openverse allows a few searches a day. */
async function authorization(): Promise<Record<string, string>> {
  await refreshSecrets();
  const key = secret("OPENVERSE_KEY");
  if (!key) return {};
  const cached = g.__openverseToken;
  if (cached?.key === key && cached.expires > Date.now()) return { Authorization: `Bearer ${cached.value}` };
  const res = await openverseToken(key).catch(() => null);
  if (!res) throw new InputError("Openverse didn't answer. Try again.");
  if ([400, 401, 403].includes(res.status)) throw new InputError("Openverse refused the key. Check it on the Keys page.");
  const body = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
  if (!res.ok || !body?.access_token) throw new InputError(`Openverse sign-in failed (HTTP ${res.status}). Try again.`);
  g.__openverseToken = { key, value: body.access_token, expires: Date.now() + Math.max(60, (body.expires_in ?? 3600) - 300) * 1000 };
  return { Authorization: `Bearer ${body.access_token}` };
}

async function openverse<T>(path: string): Promise<T> {
  const headers = await authorization();
  const res = await fetch(`${API}${path}`, { headers, signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!res) throw new InputError("Openverse didn't answer. Try again.");
  if (res.status === 401) {
    g.__openverseToken = undefined;
    throw new InputError("Openverse refused the request. Try again, or check the key on the Keys page.");
  }
  if (res.status === 404) throw new InputError("That sound is no longer on Openverse.");
  if (res.status === 429)
    throw new InputError(headers.Authorization ? "Openverse's limit is used up for now. Try again later." : "Openverse's free daily searches are used up. Add a free Openverse key on the Keys page, or try again tomorrow.");
  if (!res.ok) throw new InputError(`Openverse failed (HTTP ${res.status}). Try again.`);
  return (await res.json()) as T;
}

/** A sound as Gen offers it, or null when it can't be used (its licence, where it's from, or its length). */
function usable(a: OpenverseAudio): { item: EffectItem; info: EffectInfo } | null {
  let file: URL;
  try {
    file = new URL(a.url);
  } catch {
    return null;
  }
  const seconds = (a.duration ?? 0) / 1000;
  if (a.source !== "freesound" || file.protocol !== "https:" || file.hostname !== FILE_HOST) return null;
  if (!(EFFECT_LICENSES as readonly string[]).includes(a.license) || seconds <= 0 || seconds > MAX_SECONDS) return null;
  const version = /^\d(\.\d)?$/.test(a.license_version ?? "") ? a.license_version! : "1.0";
  const info: EffectInfo = { id: a.id, title: effectTitle(a.title ?? ""), creator: a.creator || "unknown", license: a.license as EffectLicense, version };
  return {
    info,
    item: {
      id: a.id,
      title: info.title,
      creator: info.creator,
      license: licenseName(info.license, version),
      credit: effectCredit(info),
      durationS: Math.round(seconds * 100) / 100,
      previewUrl: file.href,
      pageUrl: a.foreign_landing_url?.startsWith("https://") ? a.foreign_landing_url : `https://openverse.org/audio/${a.id}`,
    },
  };
}

const searchInput = z.object({
  q: z.string().trim().min(1, "Type what to search for").max(200),
  page: z.coerce.number().int().min(1).max(MAX_PAGE).default(1),
});
const SEARCH_TTL_MS = 24 * 60 * 60 * 1000;

export async function searchEffects(raw: unknown): Promise<EffectSearch> {
  const p = searchInput.safeParse(raw);
  if (!p.success) throw new InputError(p.error.issues[0]?.message ?? "Invalid search");
  const { q, page } = p.data;
  // Searches are limited per day, so the same one isn't asked twice.
  const cache = (g.__effectSearches ??= new Map());
  const cacheKey = `${page}:${q.toLowerCase()}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < SEARCH_TTL_MS) return hit.result;
  const qs = new URLSearchParams({ q, source: "freesound", license: EFFECT_LICENSES.join(","), page_size: String(PAGE_SIZE), page: String(page) });
  const r = await openverse<{ results: OpenverseAudio[]; page_count: number }>(`/audio/?${qs}`);
  const result: EffectSearch = { items: r.results.flatMap((a) => usable(a)?.item ?? []), more: page < Math.min(MAX_PAGE, r.page_count) };
  if (cache.size >= 200) cache.delete(cache.keys().next().value!);
  cache.set(cacheKey, { at: Date.now(), result });
  return result;
}

/** Copies a sound effect into the library (once; picking it again reuses the copy). */
export async function importEffect(user: User, rawId: unknown): Promise<SoundItem> {
  const id = z.string().uuid().safeParse(rawId);
  if (!id.success) throw new InputError("Pick a sound effect from a search");
  const [had] = await db()
    .select()
    .from(schema.assets)
    .where(like(schema.assets.storageKey, `${effectKeyPrefix(id.data)}%`));
  const known = had ? effectFromKey(had.storageKey) : null;
  if (had && known) return { id: had.id, url: publicUrl(had.storageKey), label: known.title, durationS: had.durationS, credit: effectCredit(known) };

  const found = usable(await openverse<OpenverseAudio>(`/audio/${id.data}/`));
  if (!found) throw new InputError("That sound can't be used here. Pick another one.");
  // No redirects: the file comes from the one host checked above.
  const res = await fetch(found.item.previewUrl, { redirect: "error", signal: AbortSignal.timeout(60_000) }).catch(() => null);
  if (!res?.ok) throw new InputError("Couldn't download that sound. Try again.");
  if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) throw new InputError("That sound is too big to import.");
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > MAX_BYTES) throw new InputError("That sound is too big to import.");
  if (sniffAudio(data)?.ext !== "mp3") throw new InputError("That sound isn't an MP3 file. Pick another one.");
  const seconds = audioDurationSeconds(data, "audio/mpeg") ?? found.item.durationS;
  const storageKey = effectKey(found.info);
  await putObject(storageKey, data, "audio/mpeg");
  const [asset] = await db()
    .insert(schema.assets)
    .values({ uploadedBy: user.id, type: "audio", storageKey, contentType: "audio/mpeg", durationS: Math.max(1, Math.ceil(seconds)) })
    .returning();
  // The library keeps whole seconds; the exact length matters for a sound this short.
  return { id: asset.id, url: publicUrl(storageKey), label: found.item.title, durationS: Math.max(0.1, Math.round(seconds * 100) / 100), credit: found.item.credit };
}
