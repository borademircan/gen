import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { deleteFolder } from "@/lib/folders";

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
