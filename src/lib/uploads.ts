import sharp from "sharp";
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull, like, notLike, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { assetView, InputError, START_IMAGE_TYPES, type AssetView } from "@/lib/generations";
import { audioDurationSeconds, sniffAudio } from "@/lib/audio";
import { imageDimensions } from "@/lib/image-size";
import { putObject } from "@/lib/storage";

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

export { imageDimensions } from "@/lib/image-size";

/** Identify the image type from its first bytes (don't trust the browser's content type). */
export function sniffImage(buf: Buffer): { ext: string; contentType: string } | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { ext: "png", contentType: "image/png" };
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: "jpg", contentType: "image/jpeg" };
  }
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    return { ext: "webp", contentType: "image/webp" };
  }
  return null;
}

/** Stores an uploaded image (e.g. a start frame) and records it as an asset, in the person's Private view with `private`. */
export async function createUpload(user: User, file: File, opts: { private?: boolean } = {}): Promise<AssetView> {
  if (file.size === 0) throw new InputError("The file is empty");
  if (file.size > MAX_UPLOAD_BYTES) throw new InputError("Images can be at most 20 MB");
  const data = Buffer.from(await file.arrayBuffer());
  const kind = sniffImage(data);
  if (!kind) throw new InputError("Upload a PNG, JPEG or WebP image");

  const key = `uploads/${randomUUID()}.${kind.ext}`;
  await putObject(key, data, kind.contentType);
  const dims = imageDimensions(data, kind.contentType);
  const [asset] = await db()
    .insert(schema.assets)
    .values({
      uploadedBy: user.id,
      type: "image",
      storageKey: key,
      contentType: kind.contentType,
      width: dims?.width,
      height: dims?.height,
      privateTo: opts.private ? user.id : null,
    })
    .returning();
  return assetView(asset);
}

/** Stores a mask painted on the Edit image page (a PNG, white = redraw). Kept out of the image pickers. */
export async function createMaskUpload(user: User, file: File): Promise<AssetView> {
  if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) throw new InputError("The painted area couldn't be saved");
  const data = Buffer.from(await file.arrayBuffer());
  const kind = sniffImage(data);
  if (kind?.contentType !== "image/png") throw new InputError("The painted area must be a PNG");
  const dims = imageDimensions(data, kind.contentType);
  const key = `masks/${randomUUID()}.png`;
  await putObject(key, data, kind.contentType);
  const [asset] = await db()
    .insert(schema.assets)
    .values({ uploadedBy: user.id, type: "image", storageKey: key, contentType: kind.contentType, width: dims?.width, height: dims?.height })
    .returning();
  return assetView(asset);
}

export const MAX_AUDIO_SECONDS = 300;

/** Stores an uploaded voice track (MP3 or WAV) and records it as an audio asset with its length. */
export async function createAudioUpload(user: User, file: File): Promise<AssetView> {
  if (file.size === 0) throw new InputError("The file is empty");
  if (file.size > MAX_UPLOAD_BYTES) throw new InputError("Audio can be at most 20 MB");
  const data = Buffer.from(await file.arrayBuffer());
  const kind = sniffAudio(data);
  if (!kind) throw new InputError("Upload an MP3 or WAV file");
  const seconds = audioDurationSeconds(data, kind.contentType);
  if (!seconds) throw new InputError("Couldn't read how long that audio is");
  if (seconds > MAX_AUDIO_SECONDS) throw new InputError(`Audio can be at most ${MAX_AUDIO_SECONDS / 60} minutes`);
  const key = `uploads/${randomUUID()}.${kind.ext}`;
  await putObject(key, data, kind.contentType);
  const [asset] = await db()
    .insert(schema.assets)
    .values({ uploadedBy: user.id, type: "audio", storageKey: key, contentType: kind.contentType, durationS: Math.ceil(seconds) })
    .returning();
  return assetView(asset);
}

/** Recent images usable as start frames (generated or uploaded; PNG/JPEG/WebP only). */
export async function listRecentImages(limit = 24): Promise<AssetView[]> {
  const rows = await db()
    .select()
    .from(schema.assets)
    .where(
      and(
        eq(schema.assets.type, "image"),
        inArray(schema.assets.contentType, START_IMAGE_TYPES),
        // Character reference photos stay out of the general picker.
        notLike(schema.assets.storageKey, "characters/%"),
        // Nor the masks painted on the Edit image page.
        notLike(schema.assets.storageKey, "masks/%"),
        // Nor images someone moved to their private library.
        isNull(schema.assets.privateTo),
        sql`not exists (select 1 from ${schema.generations} g where g.id = ${schema.assets.generationId} and g.private_to is not null)`,
      ),
    )
    .orderBy(desc(schema.assets.createdAt))
    .limit(limit);
  return rows.map(assetView);
}

/** Recent library audio or video (generated or uploaded), newest first, for the canvas's asset nodes. */
export async function listRecentMedia(type: "audio" | "video", limit = 40): Promise<AssetView[]> {
  const rows = await db()
    .select()
    .from(schema.assets)
    .where(
      and(
        eq(schema.assets.type, type),
        isNull(schema.assets.privateTo),
        sql`not exists (select 1 from ${schema.generations} g where g.id = ${schema.assets.generationId} and g.private_to is not null)`,
      ),
    )
    .orderBy(desc(schema.assets.createdAt))
    .limit(limit);
  return rows.map(assetView);
}

/** An uploaded picture, and whether this person uploaded it (so they can make it private). */
export type UploadView = AssetView & { mine: boolean; createdAt: string };

/**
 * Images people uploaded (not results, masks or character photos), newest first: the Library's Uploads
 * view. With `privateOnly`, the ones in this person's Private view instead.
 */
export async function listUploadedImages(user: User, opts: { privateOnly?: boolean; limit?: number } = {}): Promise<UploadView[]> {
  const rows = await db()
    .select()
    .from(schema.assets)
    .where(
      and(
        eq(schema.assets.type, "image"),
        isNull(schema.assets.generationId),
        inArray(schema.assets.contentType, START_IMAGE_TYPES),
        like(schema.assets.storageKey, "uploads/%"),
        opts.privateOnly ? eq(schema.assets.privateTo, user.id) : isNull(schema.assets.privateTo),
      ),
    )
    .orderBy(desc(schema.assets.createdAt))
    .limit(opts.limit ?? 120);
  return rows.map((a) => ({ ...assetView(a), mine: a.uploadedBy === user.id, createdAt: a.createdAt.toISOString() }));
}

export type MaskBox = { x: number; y: number; w: number; h: number };

/**
 * A mask for the assistant, which can't paint: white boxes (the areas to redraw) on black, at the
 * image's size. Boxes are fractions of the image (0–1 from the top left), slightly feathered.
 * Stored like a painted mask, so it stays out of the image pickers.
 */
export async function createBoxMask(user: User, width: number, height: number, boxes: MaskBox[]): Promise<AssetView> {
  if (!boxes.length) throw new InputError("Mark at least one area to change");
  const rects = boxes
    .map((b) => {
      const x = Math.max(0, Math.min(1, b.x)) * width;
      const y = Math.max(0, Math.min(1, b.y)) * height;
      const w = Math.max(0, Math.min(1 - Math.max(0, b.x), b.w)) * width;
      const h = Math.max(0, Math.min(1 - Math.max(0, b.y), b.h)) * height;
      return w >= 1 && h >= 1 ? `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="#fff"/>` : "";
    })
    .join("");
  if (!rects) throw new InputError("The marked areas are empty");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#000"/>${rects}</svg>`;
  const blur = Math.max(0.3, Math.min(width, height) / 300);
  const data = await sharp(Buffer.from(svg)).blur(blur).png().toBuffer();
  const key = `masks/${randomUUID()}.png`;
  await putObject(key, data, "image/png");
  const [asset] = await db().insert(schema.assets).values({ uploadedBy: user.id, type: "image", storageKey: key, contentType: "image/png", width, height }).returning();
  return assetView(asset);
}
