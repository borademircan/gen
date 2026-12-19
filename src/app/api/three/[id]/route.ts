import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { changeThreePage, deleteThreePage, getThreePage } from "@/lib/three/pages";

// GET: the page's status. POST { instruction }: a new page with that change. DELETE: remove it.
export async function GET(_req: Request, ctx: RouteContext<"/api/three/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const page = await getThreePage(user, (await ctx.params).id);
  if (!page) return NextResponse.json({ error: "3D page not found" }, { status: 404 });
  return NextResponse.json({ page });
}

export async function POST(req: Request, ctx: RouteContext<"/api/three/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { instruction?: unknown } | null;
  try {
    return NextResponse.json({ page: await changeThreePage(user, (await ctx.params).id, body ?? {}) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/three/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    await deleteThreePage(user, (await ctx.params).id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
