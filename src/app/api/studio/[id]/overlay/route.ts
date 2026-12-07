import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { addOverlay, updateOverlay } from "@/lib/studio";

// POST { prompt, name?, startS, lengthS }: Claude writes an animated overlay and it's added.
// PATCH { index, change?, name?, startS?, lengthS?, remove? }: change one (change = rewritten by Claude).
// Both return { project }. Writing takes Claude a little while (usually under a minute).
export async function POST(req: Request, ctx: RouteContext<"/api/studio/[id]/overlay">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const project = await addOverlay(user, (await ctx.params).id, await req.json().catch(() => null));
    return NextResponse.json({ project }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function PATCH(req: Request, ctx: RouteContext<"/api/studio/[id]/overlay">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const project = await updateOverlay(user, (await ctx.params).id, await req.json().catch(() => null));
    return NextResponse.json({ project });
  } catch (e) {
    return errorResponse(e);
  }
}
