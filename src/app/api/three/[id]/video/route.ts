import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { makeThreePageVideo } from "@/lib/three/pages";

// POST { duration, ratio, resolution? }: records the page to a 3D video in the library.
export async function POST(req: Request, ctx: RouteContext<"/api/three/[id]/video">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  try {
    const g = await makeThreePageVideo(user, (await ctx.params).id, body ?? {});
    return NextResponse.json({ generation: { id: g.id } }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
