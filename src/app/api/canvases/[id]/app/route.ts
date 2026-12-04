import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { saveCanvasAsApp } from "@/lib/canvases";

// { name, description } → saves the board as a one-click app (its "Ask when run" nodes become
// the app's fields). Saving the same board again updates its app. Returns { slug }.
export async function POST(req: Request, ctx: RouteContext<"/api/canvases/[id]/app">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { name?: unknown; description?: unknown } | null;
  try {
    return NextResponse.json({ slug: await saveCanvasAsApp(user, (await ctx.params).id, body ?? {}) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
