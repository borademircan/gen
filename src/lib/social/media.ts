import { and, desc, eq, inArray, sql } from "drizzle-orm";
import sharp from "sharp";
import { db, schema } from "@/db";
import type { Asset } from "@/db/schema";
import { InputError } from "@/lib/generations";
import { deleteObject, putObject, readObject, statLocal } from "@/lib/storage";
import { env } from "@/lib/env";
import { seenBy } from "@/lib/visible";
import { mediaLink } from "./link";
import type { OutFile } from "./meta";
import { mediaProblem, type SocialPlatform } from "./shared";

const { assets, episodeItems, generations } = schema;

/** A linked item's newest finished file of this type: the item itself, a design's export or a Studio render. */
async function fileOf(userId: string, link: { kind: string; itemId: string }, type: "image" | "video"): Promise<Asset | null> {
  const source =
    link.kind === "generation"
      ? eq(generations.id, link.itemId)
      : and(eq(generations.userId, userId), eq(sql`${generations.inputs}->>${link.kind === "design" ? "designId" : "studioProjectId"}`, link.itemId));
  const [row] = await db()
    .select({ asset: assets })
    .from(assets)
    .innerJoin(generations, eq(generations.id, assets.generationId))
    .where(and(source, eq(generations.status, "succeeded"), eq(assets.type, type), seenBy(generations.privateTo, { id: userId })))
    .orderBy(desc(generations.createdAt), assets.createdAt)
    .limit(1);
  return row?.asset ?? null;
}

export type EpisodeMedia = { main: Asset | null; cover: Asset | null };

/** What an episode posts: its video (the one linked last), else its thumbnail. */
export async function episodeMedia(userId: string, episodeId: string): Promise<EpisodeMedia> {
  const links = await db()
    .select()
    .from(episodeItems)
    .where(and(eq(episodeItems.episodeId, episodeId), inArray(episodeItems.role, ["video", "thumbnail"])))
    .orderBy(desc(episodeItems.addedAt));
  // Only the newest link counts: posting an older one because the newest isn't rendered yet would be a surprise.
  const video = links.find((l) => l.role === "video");
  const thumb = links.find((l) => l.role === "thumbnail");
  const image = thumb ? await fileOf(userId, thumb, "image") : null;
  if (!video) return { main: image, cover: null };
  return { main: await fileOf(userId, video, "video"), cover: image };
}

/** The file to post, checked against the platform's rules; the reason is shown to the person. */
export async function postableMedia(userId: string, episodeId: string, platform: SocialPlatform): Promise<{ main: Asset; cover: Asset | null }> {
  const { main, cover } = await episodeMedia(userId, episodeId);
  if (!main) throw new InputError("Add a finished video or image in the Media tab first (a Studio video has to be rendered, a design exported)");
  const bytes = env().STORAGE_DRIVER === "local" ? ((await statLocal(main.storageKey))?.size ?? null) : null;
  if (env().STORAGE_DRIVER === "local" && bytes === null) throw new InputError("The file to post is missing from storage");
  const problem = mediaProblem(platform, { type: main.type as "image" | "video", contentType: main.contentType, width: main.width, height: main.height, durationS: main.durationS, bytes });
  if (problem) throw new InputError(problem);
  return { main, cover };
}

const copyKeys = (postId: string) => ({ image: `social/${postId}.jpg`, cover: `social/${postId}-cover.jpg` });

/** Instagram only takes JPEG (up to 8 MB and 1440 wide), so images go out as a copy in that form. */
export const jpegBytes = async (from: Asset, width = 1440, height = 2560): Promise<Buffer> =>
  sharp(await readObject(from.storageKey))
    .rotate()
    .resize({ width, height, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .toColourspace("srgb")
    .jpeg({ quality: 92 })
    .toBuffer();

async function jpegCopy(from: Asset, key: string, ...size: [number, number] | []): Promise<string> {
  await putObject(key, await jpegBytes(from, ...size), "image/jpeg");
  return mediaLink(key);
}

/** Links Meta and TikTok can fetch the post's files from. A tall thumbnail becomes the cover of a Reel or a TikTok. */
export async function outFile(postId: string, platform: SocialPlatform, m: { main: Asset; cover: Asset | null }): Promise<OutFile> {
  const keys = copyKeys(postId);
  if (m.main.type === "image") return { type: "image", url: await jpegCopy(m.main, keys.image) };
  const tall = (platform === "instagram" || platform === "tiktok") && m.cover?.width && m.cover.height && m.cover.height > m.cover.width;
  return { type: "video", url: mediaLink(m.main.storageKey), coverUrl: tall ? await jpegCopy(m.cover!, keys.cover, ...(platform === "tiktok" ? ([1080, 1920] as const) : [])) : undefined };
}

export async function dropCopies(postId: string): Promise<void> {
  for (const key of Object.values(copyKeys(postId))) await deleteObject(key).catch(() => {});
}
