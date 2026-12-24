import { getCurrentUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { serveFile } from "@/lib/serve-file";
import { POSTER_SOURCES, statLocal, THUMB_WIDTHS, thumbLocal } from "@/lib/storage";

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

  return serveFile(req, found, {
    ...(download ? { "Content-Disposition": `attachment; filename="${filename}"` } : {}),
    "Cache-Control": "private, max-age=31536000, immutable",
    // Stored files are never allowed to run script (matters for SVG).
    "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
  });
}
