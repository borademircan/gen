import { getCurrentUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { readLocal } from "@/lib/storage";

// Serves files for STORAGE_DRIVER=local. Signed-in only. ?download=1 saves instead of showing.
export async function GET(req: Request, ctx: RouteContext<"/media/[...key]">) {
  if (!(await getCurrentUser())) return new Response("Not signed in", { status: 401 });
  if (env().STORAGE_DRIVER !== "local") return new Response("Not found", { status: 404 });

  const { key } = await ctx.params;
  const file = await readLocal(key.join("/"));
  if (!file) return new Response("Not found", { status: 404 });

  const download = new URL(req.url).searchParams.get("download") === "1";
  // Name downloads after the generation id, e.g. gen-<uuid>-0.mp4.
  const filename = `gen-${key.slice(-2).join("-")}`.replace(/[^\w.-]/g, "_");

  return new Response(new Uint8Array(file.data), {
    headers: {
      ...(download ? { "Content-Disposition": `attachment; filename="${filename}"` } : {}),
      "Content-Type": file.contentType,
      "Cache-Control": "private, max-age=31536000, immutable",
      // Stored files are never allowed to run script (matters for SVG).
      "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
