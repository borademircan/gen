import { getCurrentUser } from "@/lib/auth";
import { pageCsp, withThreeImports } from "@/lib/three/page";
import { threePageHtml } from "@/lib/three/pages";

// The 3D page itself, shown in an iframe on /3d/[id] (or opened on its own). Its CSP gives it a
// sandbox with no origin of its own, so its script can't use your session, call Gen's API or reach
// the network; the only thing it can load is three.js from Gen.
export async function GET(req: Request, ctx: RouteContext<"/api/three/[id]/html">) {
  const user = await getCurrentUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  const html = await threePageHtml(user, (await ctx.params).id);
  if (!html) return new Response("3D page not found", { status: 404 });
  // Behind the reverse proxy the request's own URL may be the internal one.
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? new URL(req.url).host;
  const proto = req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "");
  return new Response(withThreeImports(html), {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": pageCsp(`${proto}://${host}`),
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "cache-control": "private, no-store",
    },
  });
}
