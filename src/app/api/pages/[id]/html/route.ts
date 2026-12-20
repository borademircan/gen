import { getCurrentUser } from "@/lib/auth";
import { webPageCsp } from "@/lib/webpages/page";
import { webPageHtml } from "@/lib/webpages/pages";

// The page on its own (Open on its own on /pages/[id]; the page there frames it with srcdoc). Its CSP
// gives it a sandbox with no origin of its own, so its script can't use your session, call Gen's API
// or reach the network.
export async function GET(_req: Request, ctx: RouteContext<"/api/pages/[id]/html">) {
  const user = await getCurrentUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  const html = await webPageHtml(user, (await ctx.params).id);
  if (!html) return new Response("Page not found", { status: 404 });
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": webPageCsp(),
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "cache-control": "private, no-store",
    },
  });
}
