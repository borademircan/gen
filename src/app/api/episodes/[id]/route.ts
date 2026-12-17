import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { deleteEpisode, updateEpisode } from "@/lib/calendar";

// PATCH { seriesId?, number?, title?, mainIdea?, script?, status?, publishOn?, publishedUrl? }: changes an episode. DELETE: removes it.
export async function PATCH(req: Request, ctx: RouteContext<"/api/episodes/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    return NextResponse.json({ episode: await updateEpisode(user, (await ctx.params).id, await req.json().catch(() => null)) });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/episodes/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    await deleteEpisode(user, (await ctx.params).id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
