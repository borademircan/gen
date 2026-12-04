import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { deleteCanvas, getCanvas, resultViews, saveCanvas } from "@/lib/canvases";

// GET: a board with each node's latest result. PATCH { name?, graph? }: save. DELETE: remove the board.
export async function GET(_req: Request, ctx: RouteContext<"/api/canvases/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const c = await getCanvas(user, (await ctx.params).id);
  if (!c) return NextResponse.json({ error: "Board not found" }, { status: 404 });
  return NextResponse.json({ canvas: { id: c.id, name: c.name, graph: c.graph }, results: await resultViews(c.results) });
}

export async function PATCH(req: Request, ctx: RouteContext<"/api/canvases/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { name?: unknown; graph?: unknown } | null;
  try {
    await saveCanvas(user, (await ctx.params).id, body ?? {});
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/canvases/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    await deleteCanvas(user, (await ctx.params).id);
    return new NextResponse(null, { status: 204 });
  } catch (e) {
    return errorResponse(e);
  }
}
