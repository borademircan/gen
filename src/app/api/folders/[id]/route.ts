import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { addToFolder, deleteFolder } from "@/lib/folders";

// DELETE: remove a folder. Its items stay in the Library.
export async function DELETE(_req: Request, ctx: RouteContext<"/api/folders/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    await deleteFolder((await ctx.params).id);
    return new NextResponse(null, { status: 204 });
  } catch (e) {
    return errorResponse(e);
  }
}

// POST { generationId }: put an item in this project or folder (new work made while it is open).
export async function POST(req: Request, ctx: RouteContext<"/api/folders/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { generationId?: unknown } | null;
  try {
    await addToFolder(user, (await ctx.params).id, typeof body?.generationId === "string" ? body.generationId : "");
    return new NextResponse(null, { status: 204 });
  } catch (e) {
    return errorResponse(e);
  }
}
