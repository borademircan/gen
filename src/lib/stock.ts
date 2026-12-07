import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { InputError } from "@/lib/generations";
import { imageDimensions } from "@/lib/image-size";
import { secret } from "@/lib/secrets";
import { publicUrl, putObject } from "@/lib/storage";
import type { MediaItem } from "@/lib/studio";
import { sniffImage } from "@/lib/uploads";

// Stock photos and videos from Pexels (free to use, no attribution required; we credit the
// creator in the picker anyway). Searching goes through this server so the API key stays here.
// Picking one copies it into the library, so renders never depend on Pexels later.

const API = "https://api.pexels.com";
const MAX_VIDEO_BYTES = 250 * 1024 * 1024;

export type StockKind = "photo" | "video";
export type StockItem = {
  id: number;
  kind: StockKind;
  /** Small preview image (a video's poster frame). */
  thumb: string;
  width: number;
  height: number;
  durationS: number | null;
  alt: string;
  author: string;
  /** The item's page on Pexels. */
  pageUrl: string;
};

type PexelsPhoto = { id: number; width: number; height: number; url: string; alt?: string | null; photographer: string; src: { original: string; medium: string } };
type PexelsVideoFile = { id: number; quality: string | null; file_type: string; width: number | null; height: number | null; link: string };
type PexelsVideo = { id: number; width: number; height: number; url: string; image: string; duration: number; user: { name: string }; video_files: PexelsVideoFile[] };

function key(): string {
  const k = secret("PEXELS_API_KEY");
  if (!k) throw new InputError("Add your Pexels API key on the Keys page to search stock photos and videos.");
  return k;
}

async function pexels<T>(path: string): Promise<T> {
  const res = await fetch(`${API}${path}`, { headers: { Authorization: key() }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!res) throw new InputError("Pexels didn't answer. Try again.");
  if (res.status === 401 || res.status === 403) throw new InputError("Pexels refused the API key. Check it on the Keys page.");
  if (res.status === 404) throw new InputError("That item is no longer on Pexels.");
  if (res.status === 429) throw new InputError("Pexels' hourly limit is used up. Try again later.");
  if (!res.ok) throw new InputError(`Pexels search failed (HTTP ${res.status}).`);
  return (await res.json()) as T;
}

function videoTitle(v: PexelsVideo): string {
  // Pexels has no alt text for videos; the slug in its page URL describes it.
  const slug = v.url.match(/\/video\/([^/]+?)-\d+\/?$/)?.[1];
  return slug ? slug.replace(/-/g, " ") : `Video by ${v.user.name}`;
}

const searchInput = z.object({
  kind: z.enum(["photo", "video"]),
  q: z.string().trim().min(1, "Type what to search for").max(300),
  page: z.coerce.number().int().min(1).max(50).default(1),
  orientation: z.enum(["landscape", "portrait", "square"]).optional(),
});

const photoItem = (x: PexelsPhoto): StockItem => ({ id: x.id, kind: "photo", thumb: x.src.medium, width: x.width, height: x.height, durationS: null, alt: x.alt || `Photo by ${x.photographer}`, author: x.photographer, pageUrl: x.url });
const videoItem = (v: PexelsVideo): StockItem => ({ id: v.id, kind: "video", thumb: v.image, width: v.width, height: v.height, durationS: v.duration, alt: videoTitle(v), author: v.user.name, pageUrl: v.url });

/** A pasted Pexels page link, e.g. https://www.pexels.com/video/aerial-view-of-…-29581749/ */
function pexelsLink(q: string): { kind: StockKind; id: number } | null {
  const m = q.match(/^(?:https?:\/\/)?(?:www\.)?pexels\.com\/(?:[a-z]{2}-[a-z]{2}\/)?(photo|video)\/(?:[^/?#]*-)?(\d+)\/?(?:[?#].*)?$/i);
  return m ? { kind: m[1].toLowerCase() as StockKind, id: Number(m[2]) } : null;
}

export async function searchStock(raw: unknown): Promise<{ items: StockItem[]; more: boolean }> {
  const p = searchInput.safeParse(raw);
  if (!p.success) throw new InputError(p.error.issues[0]?.message ?? "Invalid search");
  const { kind, q, page, orientation } = p.data;
  const link = pexelsLink(q);
  if (link) {
    if (link.kind !== kind) throw new InputError(`That's a link to a Pexels ${link.kind}. Search ${link.kind}s to use it.`);
    const item = kind === "photo" ? photoItem(await pexels<PexelsPhoto>(`/v1/photos/${link.id}`)) : videoItem(await pexels<PexelsVideo>(`/videos/videos/${link.id}`));
    return { items: [item], more: false };
  }
  if (/^https?:\/\//i.test(q)) throw new InputError("Paste a link to a photo or video page on pexels.com, or type words to search for.");
  const qs = new URLSearchParams({ query: q, per_page: "24", page: String(page), ...(orientation ? { orientation } : {}) });
  if (kind === "photo") {
    const r = await pexels<{ photos: PexelsPhoto[]; next_page?: string }>(`/v1/search?${qs}`);
    return {
      more: Boolean(r.next_page),
      items: r.photos.map(photoItem),
    };
  }
  const r = await pexels<{ videos: PexelsVideo[]; next_page?: string }>(`/videos/search?${qs}`);
  return {
    more: Boolean(r.next_page),
    items: r.videos.map(videoItem),
  };
}

/** The MP4 to keep: the largest whose long side is at most 1920 px (renders are 1080p at most), else the smallest. */
function pickFile(files: PexelsVideoFile[]): PexelsVideoFile | null {
  const mp4 = files.filter((f) => f.file_type === "video/mp4" && f.width && f.height);
  const long = (f: PexelsVideoFile) => Math.max(f.width!, f.height!);
  const fits = mp4.filter((f) => long(f) <= 1920).sort((a, b) => long(b) - long(a));
  return fits[0] ?? mp4.sort((a, b) => long(a) - long(b))[0] ?? null;
}

async function download(url: string, max: number): Promise<Buffer> {
  const res = await fetch(url, { signal: AbortSignal.timeout(180_000) }).catch(() => null);
  if (!res?.ok || !res.body) throw new InputError("Couldn't download it from Pexels. Try again.");
  if (Number(res.headers.get("content-length") ?? 0) > max) throw new InputError("That file is too big to import.");
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > max) throw new InputError("That file is too big to import.");
  return buf;
}

const importInput = z.object({ kind: z.enum(["photo", "video"]), id: z.number().int().positive() });

/** Copies a Pexels photo or video into the library (once; picking it again reuses the copy). */
export async function importStock(user: User, raw: unknown): Promise<MediaItem> {
  const p = importInput.safeParse(raw);
  if (!p.success) throw new InputError("Pick a stock photo or video");
  const { kind, id } = p.data;
  const existing = async (storageKey: string) => (await db().select().from(schema.assets).where(eq(schema.assets.storageKey, storageKey)))[0];

  if (kind === "photo") {
    const x = await pexels<PexelsPhoto>(`/v1/photos/${id}`);
    const label = (x.alt || `Photo by ${x.photographer}`).slice(0, 80);
    const storageKey = `stock/pexels-photo-${id}.jpg`;
    let asset = await existing(storageKey);
    if (!asset) {
      // Pexels' image CDN resizes on request; 2560 px is plenty for a 1080p render.
      const data = await download(`${x.src.original}?auto=compress&cs=tinysrgb&fit=max&w=2560&h=2560`, 30 * 1024 * 1024);
      const type = sniffImage(data);
      if (!type) throw new InputError("Pexels sent something that isn't an image.");
      const dims = imageDimensions(data, type.contentType);
      await putObject(storageKey, data, type.contentType);
      [asset] = await db()
        .insert(schema.assets)
        .values({ uploadedBy: user.id, type: "image", storageKey, contentType: type.contentType, width: dims?.width, height: dims?.height })
        .returning();
    }
    return { id: asset.id, type: "image", url: publicUrl(asset.storageKey), label, durationS: null, width: asset.width, height: asset.height };
  }

  const v = await pexels<PexelsVideo>(`/videos/videos/${id}`);
  const file = pickFile(v.video_files);
  if (!file) throw new InputError("Pexels has no MP4 of that video.");
  const label = videoTitle(v).slice(0, 80);
  const storageKey = `stock/pexels-video-${id}-${file.id}.mp4`;
  let asset = await existing(storageKey);
  if (!asset) {
    const data = await download(file.link, MAX_VIDEO_BYTES);
    await putObject(storageKey, data, "video/mp4");
    [asset] = await db()
      .insert(schema.assets)
      .values({ uploadedBy: user.id, type: "video", storageKey, contentType: "video/mp4", width: file.width, height: file.height, durationS: Math.max(1, Math.round(v.duration)) })
      .returning();
  }
  return { id: asset.id, type: "video", url: publicUrl(asset.storageKey), label, durationS: asset.durationS, width: asset.width, height: asset.height };
}
