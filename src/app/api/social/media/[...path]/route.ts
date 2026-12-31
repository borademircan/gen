import { env } from "@/lib/env";
import { serveFile } from "@/lib/serve-file";
import { appFor } from "@/lib/social/accounts";
import { openMediaLink } from "@/lib/social/link";
import { checkFile } from "@/lib/social/tiktok";
import { statLocal } from "@/lib/storage";

// Where Instagram, Facebook and TikTok download a post's file. No sign-in: the link is signed for one file and
// ends after two hours (lib/social/link.ts). A name on its own is the file TikTok looks for to check that this address is Gen's.
export async function GET(req: Request, ctx: RouteContext<"/api/social/media/[...path]">) {
  const { path } = await ctx.params;
  if (path.length === 1) {
    const text = await checkFile(path[0], () => appFor("tiktok"));
    return text ? new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } }) : new Response("Not found", { status: 404 });
  }
  const key = env().STORAGE_DRIVER === "local" ? openMediaLink(path) : null;
  const found = key ? await statLocal(key) : null;
  if (!found) return new Response("Not found", { status: 404 });
  return serveFile(req, found, { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex", "Content-Security-Policy": "default-src 'none'; sandbox" });
}
