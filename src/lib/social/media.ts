import { and, desc, eq, inArray, sql } from "drizzle-orm";
import sharp from "sharp";
import { db, schema } from "@/db";
import type { Asset } from "@/db/schema";
import { InputError } from "@/lib/generations";
import { deleteObject, putObject, readObject, statLocal } from "@/lib/storage";
import { env } from "@/lib/env";
import { imagesToPdf, type PdfImage } from "@/lib/pdf";
import { seenBy } from "@/lib/visible";
import { mediaLink } from "./link";
import type { OutFile } from "./meta";
import { accountPlatform, mediaProblem, SOCIAL, type SocialPlatform } from "./shared";

const { assets, episodeItems, generations } = schema;

/** The most files Instagram's API takes in one carousel (its content publishing docs: "up to 20"). */
export const IG_CAROUSEL_MAX = 20;
export const igCarouselProblem = (count: number) => (count > IG_CAROUSEL_MAX ? `Instagram takes up to ${IG_CAROUSEL_MAX} files in a carousel, and this one has ${count}. Remove some pages or scenes.` : null);

/**
 * A linked item's newest finished files of this type, in order: one for most things, several for a
 * design with pages or a Studio project rendered as scene clips (a carousel).
 */
async function filesOf(userId: string, link: { kind: string; itemId: string }, type: "image" | "video"): Promise<Asset[]> {
  const first = await fileOf(userId, link, type);
  if (!first?.generationId) return first ? [first] : [];
  const all = await db()
    .select()
    .from(assets)
    .where(and(eq(assets.generationId, first.generationId), eq(assets.type, type)))
    .orderBy(assets.createdAt, assets.storageKey);
  return all.length ? all : [first];
}

/** A linked item's newest finished file of this type: the item itself, a design's export or a Studio render. */
async function fileOf(userId: string, link: { kind: string; itemId: string }, type: "image" | "video"): Promise<Asset | null> {
  const source =
    link.kind === "generation"
      ? eq(generations.id, link.itemId)
      : and(
          eq(generations.userId, userId),
          eq(sql`${generations.inputs}->>${link.kind === "design" ? "designId" : "studioProjectId"}`, link.itemId),
          // A Studio video's whole render, not its scene clips: those are linked as their own library item.
          link.kind === "studio" ? sql`${generations.inputs}->>'carousel' is null` : undefined,
        );
  const [row] = await db()
    .select({ asset: assets })
    .from(assets)
    .innerJoin(generations, eq(generations.id, assets.generationId))
    .where(and(source, eq(generations.status, "succeeded"), eq(assets.type, type), seenBy(generations.privateTo, { id: userId })))
    .orderBy(desc(generations.createdAt), assets.createdAt)
    .limit(1);
  return row?.asset ?? null;
}

/** `items`: every file to post, in order; more than one makes a carousel (`main` is the first). */
export type EpisodeMedia = { main: Asset | null; cover: Asset | null; items: Asset[] };

/**
 * What an episode posts to a channel: its video (the one linked last), else its thumbnail. A channel
 * with items of its own (a LinkedIn carousel, an Instagram video carousel) uses only those; the
 * others use the episode's general items. Without a channel: the general items.
 */
export async function episodeMedia(userId: string, episodeId: string, platform?: string, variant: "" | "A" | "B" = ""): Promise<EpisodeMedia> {
  const all = await db()
    .select()
    .from(episodeItems)
    .where(and(eq(episodeItems.episodeId, episodeId), inArray(episodeItems.role, ["video", "thumbnail"])))
    .orderBy(desc(episodeItems.addedAt));
  // One version of a trial (A/B tests): that version's own items ("instagram:B"). Version A without its own
  // posts the episode's usual video; version B has to have its own.
  if (platform && variant) {
    const mine = all.filter((l) => l.platform === `${platform}:${variant}`);
    if (mine.length || variant === "B") return fromLinks(userId, mine);
  }
  const own = platform ? all.filter((l) => l.platform === platform) : [];
  return fromLinks(userId, own.length ? own : all.filter((l) => l.platform === ""));
}

async function fromLinks(userId: string, links: (typeof episodeItems.$inferSelect)[]): Promise<EpisodeMedia> {
  // Only the newest link counts: posting an older one because the newest isn't rendered yet would be a surprise.
  const video = links.find((l) => l.role === "video");
  const thumb = links.find((l) => l.role === "thumbnail");
  if (!video) {
    const images = thumb ? await filesOf(userId, thumb, "image") : [];
    return { main: images[0] ?? null, cover: null, items: images };
  }
  const clips = await filesOf(userId, video, "video");
  return { main: clips[0] ?? null, cover: thumb ? await fileOf(userId, thumb, "image") : null, items: clips };
}

/** The file to post, checked against the platform's rules; the reason is shown to the person. */
export async function postableMedia(userId: string, episodeId: string, platform: SocialPlatform, variant: "" | "A" | "B" = ""): Promise<{ main: Asset; cover: Asset | null; items: Asset[] }> {
  const { main, cover, items } = await episodeMedia(userId, episodeId, platform, variant);
  if (variant) {
    // A trial reel is one video.
    if (!main || main.type !== "video") throw new InputError(`Version ${variant} needs a video: in the Media tab, link one and set "For" to ${SOCIAL[platform].label} · version ${variant}${variant === "A" ? " (or give the episode a video)" : ""}`);
    if (items.length > 1) throw new InputError(`Version ${variant} is a trial reel: one video, not a carousel`);
  }
  if (!main) throw new InputError("Add a finished video or image in the Media tab first (a Studio video has to be rendered, a design exported)");
  const label = SOCIAL[platform].label;
  if (items.length > 1) {
    const kind = main.type === "video" ? "video carousel (scene clips)" : "carousel";
    // Instagram mixes images and videos; LinkedIn (as a PDF document) and Facebook (as an album post) take images only.
    if (platform !== "instagram" && (main.type !== "image" || accountPlatform(platform) === "youtube"))
      throw new InputError(`This episode's media is a ${kind} of ${items.length} files, which ${label} doesn't take from Gen. Link a single ${main.type === "video" ? "video (render the whole project)" : "image (export one page)"} for ${label}.`);
    const tooMany = platform === "instagram" ? igCarouselProblem(items.length) : null;
    if (tooMany) throw new InputError(tooMany);
  }
  for (const [i, f] of items.entries()) {
    const bytes = env().STORAGE_DRIVER === "local" ? ((await statLocal(f.storageKey))?.size ?? null) : null;
    if (env().STORAGE_DRIVER === "local" && bytes === null) throw new InputError(`The file to post${items.length > 1 ? ` (${i + 1} of ${items.length})` : ""} is missing from storage`);
    const problem = mediaProblem(platform, { type: f.type as "image" | "video", contentType: f.contentType, width: f.width, height: f.height, durationS: f.durationS, bytes });
    if (problem) throw new InputError(items.length > 1 ? `Slide ${i + 1}: ${problem}` : problem);
    if (items.length > 1 && f.type === "video" && f.durationS !== null && f.durationS > 60) throw new InputError(`Slide ${i + 1}: a video in a carousel is up to 60 seconds`);
  }
  return { main, cover, items };
}

const copyKeys = (postId: string) => ({
  image: `social/${postId}.jpg`,
  cover: `social/${postId}-cover.jpg`,
  ...Object.fromEntries(Array.from({ length: IG_CAROUSEL_MAX }, (_, i) => [`item${i}`, `social/${postId}-${i}.jpg`])),
  ...Object.fromEntries(Array.from({ length: IG_CAROUSEL_MAX }, (_, i) => [`story${i}`, `social/${postId}-story-${i}.jpg`])),
});

/**
 * IPTC's mark for "made by a trained algorithm" (its Digital Source Type), as XMP: the metadata Meta says it reads
 * to label images as AI-made. The copy below is made fresh, so a mark the original file had would be lost without it.
 */
export const AI_XMP =
  '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/"><Iptc4xmpExt:DigitalSourceType>http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia</Iptc4xmpExt:DigitalSourceType></rdf:Description></rdf:RDF></x:xmpmeta>';

/** Instagram only takes JPEG (up to 8 MB and 1440 wide), so images go out as a copy in that form. `ai`: marked as AI-made in the file. */
export const jpegBytes = async (from: Asset, ai = false): Promise<Buffer> => {
  const img = sharp(await readObject(from.storageKey))
    .rotate()
    .resize({ width: 1440, height: 2560, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .toColourspace("srgb");
  return (ai ? img.withXmp(AI_XMP) : img).jpeg({ quality: 92 }).toBuffer();
};

async function jpegCopy(from: Asset, key: string, ai: boolean): Promise<string> {
  await putObject(key, await jpegBytes(from, ai), "image/jpeg");
  return mediaLink(key);
}

/** Links Meta can fetch the post's files from. A tall thumbnail becomes the Reel's cover. */
export async function outFile(postId: string, platform: SocialPlatform, m: { main: Asset; cover: Asset | null }, ai: boolean): Promise<OutFile> {
  const keys = copyKeys(postId);
  if (m.main.type === "image") return { type: "image", url: await jpegCopy(m.main, keys.image, ai) };
  const tall = platform === "instagram" && m.cover?.width && m.cover.height && m.cover.height > m.cover.width;
  return { type: "video", url: mediaLink(m.main.storageKey), coverUrl: tall ? await jpegCopy(m.cover!, keys.cover, ai) : undefined };
}

/** A carousel's images as one PDF, a page each, in order: what LinkedIn shows as a swipeable document. */
export async function carouselPdf(items: Asset[]): Promise<Buffer> {
  // Not marked: LinkedIn shows a document's pages as its own renders, without the images' metadata.
  const pages: PdfImage[] = [];
  for (const f of items) {
    const jpeg = await jpegBytes(f);
    const { width = 0, height = 0 } = await sharp(jpeg).metadata();
    pages.push({ jpeg, width, height });
  }
  return imagesToPdf(pages);
}

/** A carousel's files, in order, as links Meta can fetch (images as JPEG copies). */
export async function outFiles(postId: string, items: Asset[], ai: boolean): Promise<OutFile[]> {
  const out: OutFile[] = [];
  for (const [i, f] of items.entries()) {
    out.push(f.type === "image" ? { type: "image", url: await jpegCopy(f, `social/${postId}-${i}.jpg`, ai) } : { type: "video", url: mediaLink(f.storageKey) });
  }
  return out;
}

/**
 * A post's files as story frames, in order: images as JPEG copies, videos of 3–60 seconds (the most a
 * story frame holds); `skipped` counts the videos too long or short for a story.
 */
export async function storyFiles(postId: string, items: Asset[], ai: boolean): Promise<{ files: OutFile[]; skipped: number }> {
  const files: OutFile[] = [];
  let skipped = 0;
  for (const [i, f] of items.slice(0, IG_CAROUSEL_MAX).entries()) {
    if (f.type === "image") files.push({ type: "image", url: await jpegCopy(f, `social/${postId}-story-${i}.jpg`, ai) });
    else if (f.type === "video" && (f.durationS === null || (f.durationS >= 3 && f.durationS <= 60))) files.push({ type: "video", url: mediaLink(f.storageKey) });
    else skipped++;
  }
  return { files, skipped };
}

export async function dropCopies(postId: string): Promise<void> {
  for (const key of Object.values(copyKeys(postId))) await deleteObject(key).catch(() => {});
}
