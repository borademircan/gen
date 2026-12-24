import { open, type FileHandle } from "node:fs/promises";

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

/** Answers with a stored file, streamed from disk, whole or the byte range asked for. */
export function serveFile(req: Request, found: { file: string; size: number; contentType: string }, extra: Record<string, string>): Response {
  const headers: Record<string, string> = { "Content-Type": found.contentType, "Accept-Ranges": "bytes", "X-Content-Type-Options": "nosniff", ...extra };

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
