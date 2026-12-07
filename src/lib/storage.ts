import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { env } from "@/lib/env";

// Two drivers: "local" (files on the VPS volume, served by /media/*) and "s3" (R2/MinIO).

// File extension ↔ content type.
const EXT_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  txt: "text/plain",
  wav: "audio/wav",
};

export function extForContentType(ct: string): string {
  const found = Object.entries(EXT_TYPES).find(([, t]) => t === ct.split(";")[0].trim());
  return found ? found[0] : "bin";
}

let s3: S3Client | undefined;
function s3Client(): S3Client {
  const e = env();
  if (!s3) {
    if (!e.S3_ENDPOINT || !e.S3_BUCKET || !e.S3_ACCESS_KEY_ID || !e.S3_SECRET_ACCESS_KEY || !e.S3_PUBLIC_URL) {
      throw new Error("STORAGE_DRIVER=s3 needs S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_PUBLIC_URL");
    }
    s3 = new S3Client({
      region: e.S3_REGION,
      endpoint: e.S3_ENDPOINT,
      credentials: { accessKeyId: e.S3_ACCESS_KEY_ID, secretAccessKey: e.S3_SECRET_ACCESS_KEY },
      forcePathStyle: true,
    });
  }
  return s3;
}

function localPath(key: string): string {
  const root = path.resolve(env().LOCAL_STORAGE_DIR);
  const full = path.resolve(root, key);
  if (!full.startsWith(root + path.sep)) throw new Error("Invalid storage key");
  return full;
}

export async function putObject(key: string, data: Buffer, contentType: string): Promise<void> {
  if (env().STORAGE_DRIVER === "s3") {
    await s3Client().send(
      new PutObjectCommand({ Bucket: env().S3_BUCKET, Key: key, Body: data, ContentType: contentType }),
    );
    return;
  }
  const file = localPath(key);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, data);
}

export function publicUrl(key: string): string {
  if (env().STORAGE_DRIVER === "s3") return `${env().S3_PUBLIC_URL!.replace(/\/$/, "")}/${key}`;
  return `/media/${key}`;
}

/** Permanently removes a stored file. Missing files are ignored. */
export async function deleteObject(key: string): Promise<void> {
  if (env().STORAGE_DRIVER === "s3") {
    await s3Client().send(new DeleteObjectCommand({ Bucket: env().S3_BUCKET, Key: key }));
    return;
  }
  await rm(localPath(key), { force: true });
  for (const w of THUMB_WIDTHS) await rm(thumbPath(key, w), { force: true });
}

/** Reads a stored file with either driver (used by the worker for start images). */
export async function readObject(key: string): Promise<Buffer> {
  if (env().STORAGE_DRIVER === "s3") {
    const res = await s3Client().send(new GetObjectCommand({ Bucket: env().S3_BUCKET, Key: key }));
    if (!res.Body) throw new Error(`Empty object: ${key}`);
    return Buffer.from(await res.Body.transformToByteArray());
  }
  return readFile(localPath(key));
}

/**
 * Thumbnail widths the /media route makes (?w=…): 800 for grid cards at up to 2x pixel density,
 * 1600 for the detail page before you zoom in.
 */
export const THUMB_WIDTHS = [800, 1600] as const;
const THUMB_SOURCES = new Set(["png", "jpg", "jpeg", "webp"]);
/** Videos get a poster instead: a still frame, made with ffmpeg. */
export const POSTER_SOURCES = new Set(["mp4", "webm"]);

/** A PNG of the frame at 0.1s (the first frame of very short clips), via ffmpeg. */
async function videoFrame(file: string): Promise<Buffer> {
  const { execFile } = await import("node:child_process");
  const grab = (at: string) =>
    new Promise<Buffer>((resolve, reject) => {
      execFile(
        "ffmpeg",
        ["-v", "error", "-ss", at, "-i", file, "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "pipe:1"],
        { encoding: "buffer", maxBuffer: 64 * 1024 * 1024, timeout: 30_000 },
        (err, stdout) => (err ? reject(err) : stdout.length ? resolve(stdout) : reject(new Error("ffmpeg returned no frame"))),
      );
    });
  return grab("0.1").catch(() => grab("0"));
}

/** Where a thumbnail of a stored file is cached: <root>/.thumbs/<width>/<key>.webp */
function thumbPath(key: string, width: number): string {
  return localPath(`.thumbs/${width}/${key}.webp`);
}

/**
 * Local driver only: a smaller WebP copy of a stored image, or a poster frame of a stored video,
 * made on first request and kept on disk. Returns null for other files (the caller serves the
 * original), if the file is missing, or if an image copy wouldn't be smaller than the original.
 */
export async function thumbLocal(key: string, width: number): Promise<{ file: string; size: number; contentType: string } | null> {
  const ext = key.split(".").pop()?.toLowerCase() ?? "";
  const video = POSTER_SOURCES.has(ext);
  if (!THUMB_SOURCES.has(ext) && !video) return null;
  const original = await statLocal(key);
  if (!original) return null;
  const file = thumbPath(key, width);
  let size: number;
  try {
    size = (await stat(file)).size;
  } catch {
    // Not made yet.
    const { default: sharp } = await import("sharp");
    const data = await sharp(video ? await videoFrame(original.file) : original.file)
      .rotate() // honour EXIF orientation before it's stripped
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: 78 })
      .toBuffer();
    await mkdir(path.dirname(file), { recursive: true });
    // Write then rename so a parallel request never reads a half-written file.
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, data);
    await rename(tmp, file);
    size = data.length;
  }
  // Not smaller than the original (already small or well compressed): the caller serves the original.
  if (!video && size >= original.size) return null;
  return { file, size, contentType: "image/webp" };
}

/**
 * Local driver only: finds a stored file for the /media route, which streams it from disk.
 * Returns null if missing or invalid.
 */
export async function statLocal(key: string): Promise<{ file: string; size: number; contentType: string } | null> {
  try {
    const file = localPath(key);
    const info = await stat(file);
    if (!info.isFile()) return null;
    const ext = key.split(".").pop()?.toLowerCase() ?? "";
    return { file, size: info.size, contentType: EXT_TYPES[ext] ?? "application/octet-stream" };
  } catch {
    return null;
  }
}
