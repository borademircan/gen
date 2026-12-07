import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { deleteStudioProject, saveStudioProject } from "@/lib/studio";

// PATCH { name?, timeline? }: save the project. DELETE: remove it (its renders stay in the library).
export async function PATCH(req: Request, ctx: RouteContext<"/api/studio/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = await req.json().catch(() => null);
  try {
    const p = await saveStudioProject(user, (await ctx.params).id, body ?? {});
    return NextResponse.json({ project: { id: p.id, name: p.name, updatedAt: p.updatedAt } });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/studio/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    await deleteStudioProject(user, (await ctx.params).id);
    return new NextResponse(null, { status: 204 });
  } catch (e) {
    return errorResponse(e);
  }
}
