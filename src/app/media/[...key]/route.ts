import { open, type FileHandle } from "node:fs/promises";
import { getCurrentUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { POSTER_SOURCES, statLocal, THUMB_WIDTHS, thumbLocal } from "@/lib/storage";

/**
 * Parses a single-range "Range: bytes=…" header. Returns the inclusive byte range, "invalid" for a
 * range that can't be served (416), or null to send the whole file (no header, or several ranges).
 */
function parseRange(header: string | null, size: number): { start: number; end: number } | "invalid" | null {
  const m = header?.match(/^bytes=(\d*)-(\d*)$/);
  if (!m) return null;
  const [, from, to] = m;
  if (!from && !to) return "invalid";
  let start: number;
  let end: number;
  if (!from) {
    // "bytes=-500": the last 500 bytes.
    start = Math.max(0, size - Number(to));
    end = size - 1;
  } else {
    start = Number(from);
    end = to ? Math.min(Number(to), size - 1) : size - 1;
  }
  if (start >= size || start > end) return "invalid";
  return { start, end };
}

const CHUNK = 64 * 1024;

/**
 * Bytes start..end (inclusive) of a file, read only when the response asks for more. Unlike
 * Readable.toWeb(createReadStream()), nothing is pushed after the browser goes away: that one
 * sometimes enqueued into an already-closed stream when a request was aborted, which crashed
 * as an uncaughtException ("Controller is already closed").
 */
function fileStream(file: string, start: number, end: number): ReadableStream<Uint8Array> {
  let fh: FileHandle | undefined;
  let pos = start;
  let done = false;
  const finish = async () => {
    if (done) return;
    done = true;
    await fh?.close().catch(() => {});
  };
  return new ReadableStream<Uint8Array>({
    async start() {
      fh = await open(file, "r");
    },
    async pull(controller) {
      if (done || !fh) return; // cancelled
      const len = Math.min(CHUNK, end - pos + 1);
      if (len <= 0) {
        await finish();
        controller.close();
        return;
      }
      const buf = Buffer.allocUnsafe(len);
      const { bytesRead } = await fh.read(buf, 0, len, pos);
      if (done) return; // cancelled while reading
      if (bytesRead === 0) {
        await finish();
        controller.close();
        return;
      }
      pos += bytesRead;
      controller.enqueue(new Uint8Array(buf.buffer, buf.byteOffset, bytesRead));
    },
    cancel: finish,
  });
}

// Serves files for STORAGE_DRIVER=local. Signed-in only. ?download=1 saves instead of showing.
// Streams from disk and answers byte ranges, so a video thumbnail (preload="metadata") fetches only
// the start of the file, and playback can begin and seek without downloading all of it.
export async function GET(req: Request, ctx: RouteContext<"/media/[...key]">) {
  if (!(await getCurrentUser())) return new Response("Not signed in", { status: 401 });
  if (env().STORAGE_DRIVER !== "local") return new Response("Not found", { status: 404 });

  const { key } = await ctx.params;
  const params = new URL(req.url).searchParams;
  const download = params.get("download") === "1";
  // ?w=800: a smaller WebP copy of an image, or a poster frame of a video. An image falls back to
  // the original if the copy can't be made; a video poster doesn't (the video isn't an image).
  const width = Number(params.get("w"));
  let found: Awaited<ReturnType<typeof statLocal>> = null;
  if (!download && (THUMB_WIDTHS as readonly number[]).includes(width)) {
    const path = key.join("/");
    found = await thumbLocal(path, width).catch((e) => {
      console.error("[media] thumbnail failed", path, e);
      return null;
    });
    if (!found && POSTER_SOURCES.has(path.split(".").pop()?.toLowerCase() ?? "")) {
      return new Response("No poster", { status: 404 });
    }
  }
  found ??= await statLocal(key.join("/"));
  if (!found) return new Response("Not found", { status: 404 });

  // Name downloads after the generation id, e.g. gen-<uuid>-0.mp4.
  const filename = `gen-${key.slice(-2).join("-")}`.replace(/[^\w.-]/g, "_");

  const headers: Record<string, string> = {
    ...(download ? { "Content-Disposition": `attachment; filename="${filename}"` } : {}),
    "Content-Type": found.contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=31536000, immutable",
    // Stored files are never allowed to run script (matters for SVG).
    "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
    "X-Content-Type-Options": "nosniff",
  };

  if (found.size === 0) return new Response(null, { status: 200, headers: { ...headers, "Content-Length": "0" } });

  const range = parseRange(req.headers.get("range"), found.size);
  if (range === "invalid") {
    return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${found.size}` } });
  }
  const { start, end } = range ?? { start: 0, end: found.size - 1 };

  return new Response(fileStream(found.file, start, end), {
    status: range ? 206 : 200,
    headers: {
      ...headers,
      "Content-Length": String(end - start + 1),
      ...(range ? { "Content-Range": `bytes ${start}-${end}/${found.size}` } : {}),
    },
  });
}
