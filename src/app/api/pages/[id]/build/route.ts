import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { getWebPage, webPageBuild } from "@/lib/webpages/pages";
import { liveStream } from "@/lib/live-stream";

// GET: the live build of a page a team of agents is building (what each has written so far), or { build: null }.
export async function GET(req: Request, ctx: RouteContext<"/api/pages/[id]/build">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const id = (await ctx.params).id;
    // ?stream=1: each change pushed as it happens (server-sent events) instead of polled.
    if (new URL(req.url).searchParams.get("stream") === "1") {
      if (!(await getWebPage(user, id))) return NextResponse.json({ error: "Page not found" }, { status: 404 });
      return liveStream(() => webPageBuild(user, id), (b) => !b || b.phase === "done" || b.phase === "failed");
    }
    return NextResponse.json({ build: await webPageBuild(user, id) }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
