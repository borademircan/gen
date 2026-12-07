import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { deleteApp } from "@/lib/apps";
import { getCurrentUser } from "@/lib/auth";

// DELETE: remove an app (board-made) or hide it (built-in). Its past runs stay in the Library.
export async function DELETE(_req: Request, ctx: RouteContext<"/api/apps/[slug]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    await deleteApp((await ctx.params).slug);
    return new NextResponse(null, { status: 204 });
  } catch (e) {
    return errorResponse(e);
  }
}
