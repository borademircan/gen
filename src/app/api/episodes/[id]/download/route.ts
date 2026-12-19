import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { attachment, zipStream } from "@/lib/downloads";
import { episodeDownload } from "@/lib/episode-download";

// GET: a zip of everything in one of your episodes: its text as Markdown, and each linked item's files by role.
export async function GET(_req: Request, ctx: RouteContext<"/api/episodes/[id]/download">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const { name, files } = await episodeDownload(user, (await ctx.params).id);
    return new Response(zipStream(files), { headers: { "Content-Type": "application/zip", ...attachment(`${name}.zip`) } });
  } catch (e) {
    return errorResponse(e);
  }
}
