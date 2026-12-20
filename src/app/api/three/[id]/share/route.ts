import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { setThreeShare } from "@/lib/three/share";

// POST { mode: "off" | "public" | "password", password? }: who can open the page's share link.
export async function POST(req: Request, ctx: RouteContext<"/api/three/[id]/share">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as unknown;
  try {
    return NextResponse.json({ share: await setThreeShare(user, (await ctx.params).id, body ?? {}) });
  } catch (e) {
    return errorResponse(e);
  }
}
