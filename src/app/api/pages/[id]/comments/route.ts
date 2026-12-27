import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { commentOnWebPage } from "@/lib/webpages/pages";

// POST { section, path, excerpt, text }: a comment pinned to part of the page. While agents build it,
// the section's agent takes it in ({ comment }); on a finished page it makes a new version ({ page }).
export async function POST(req: Request, ctx: RouteContext<"/api/pages/[id]/comments">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    return NextResponse.json(await commentOnWebPage(user, (await ctx.params).id, await req.json().catch(() => null)), { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
