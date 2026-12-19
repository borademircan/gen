import { getCurrentUser } from "@/lib/auth";
import { publicOrigin } from "@/lib/three/origin";
import { pageCsp, withThreeImports } from "@/lib/three/page";
import { threePageHtml } from "@/lib/three/pages";

// The 3D page on its own (Open on its own on /3d/[id]; the page there frames it with srcdoc). Its CSP gives it a
// sandbox with no origin of its own, so its script can't use your session, call Gen's API or reach
// the network; the only thing it can load is three.js from Gen.
export async function GET(_req: Request, ctx: RouteContext<"/api/three/[id]/html">) {
  const user = await getCurrentUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  const html = await threePageHtml(user, (await ctx.params).id);
  if (!html) return new Response("3D page not found", { status: 404 });
  return new Response(withThreeImports(html), {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": pageCsp(await publicOrigin()),
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "cache-control": "private, no-store",
    },
  });
}
