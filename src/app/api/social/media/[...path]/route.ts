import { env } from "@/lib/env";
import { serveFile } from "@/lib/serve-file";
import { openMediaLink } from "@/lib/social/link";
import { statLocal } from "@/lib/storage";

// Where Instagram and Facebook download a post's file. No sign-in: the link is signed for one file and
// ends after two hours (lib/social/link.ts).
export async function GET(req: Request, ctx: RouteContext<"/api/social/media/[...path]">) {
  const key = env().STORAGE_DRIVER === "local" ? openMediaLink((await ctx.params).path) : null;
  const found = key ? await statLocal(key) : null;
  if (!found) return new Response("Not found", { status: 404 });
  return serveFile(req, found, { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex", "Content-Security-Policy": "default-src 'none'; sandbox" });
}
