import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { deleteDesign, designImageUrls, getDesign, saveDesign } from "@/lib/design";

// GET: the design and its layers, with where its images load from. PATCH { name?, doc? }: save it. DELETE: remove it (its exports stay in the library).
export async function GET(_req: Request, ctx: RouteContext<"/api/designs/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const design = await getDesign(user, (await ctx.params).id);
  if (!design) return NextResponse.json({ error: "Design not found" }, { status: 404 });
  return NextResponse.json({ design, imageUrls: await designImageUrls([design.doc]) });
}

export async function PATCH(req: Request, ctx: RouteContext<"/api/designs/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { name?: unknown; doc?: unknown } | null;
  try {
    return NextResponse.json({ design: await saveDesign(user, (await ctx.params).id, body ?? {}) });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/designs/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    await deleteDesign(user, (await ctx.params).id);
    return new NextResponse(null, { status: 204 });
  } catch (e) {
    return errorResponse(e);
  }
}
