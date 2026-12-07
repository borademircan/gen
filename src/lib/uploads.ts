import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, notLike } from "drizzle-orm";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { assetView, InputError, START_IMAGE_TYPES, type AssetView } from "@/lib/generations";
import { audioDurationSeconds, sniffAudio } from "@/lib/audio";
import { putObject } from "@/lib/storage";

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

/** Pixel size read from the file header (PNG, JPEG, WebP). Null if the header can't be read. */
export function imageDimensions(buf: Buffer, contentType: string): { width: number; height: number } | null {
  try {
    if (contentType === "image/png") return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    if (contentType === "image/jpeg") {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) {
          i++;
          continue;
        }
        const marker = buf[i + 1];
        // Start-of-frame markers carry the size (C0–CF except C4, C8, CC).
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
        }
        i += 2 + buf.readUInt16BE(i + 2);
      }
      return null;
    }
    if (contentType === "image/webp") {
      const chunk = buf.toString("ascii", 12, 16);
      if (chunk === "VP8 ") return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
      if (chunk === "VP8L") {
        const b = buf.readUInt32LE(21);
        return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
      }
      if (chunk === "VP8X") return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    }
  } catch {
    // truncated header
  }
  return null;
}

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

/** Stores an uploaded image (e.g. a start frame) and records it as an asset. */
export async function createUpload(user: User, file: File): Promise<AssetView> {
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
      ),
    )
    .orderBy(desc(schema.assets.createdAt))
    .limit(limit);
  return rows.map(assetView);
}
