import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { setEpisodeItem } from "@/lib/calendar";

// PUT { kind: "generation" | "design" | "studio", id, on }: links an item to the episode, or unlinks it.
export async function PUT(req: Request, ctx: RouteContext<"/api/episodes/[id]/items">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    await setEpisodeItem(user, (await ctx.params).id, await req.json().catch(() => null));
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
