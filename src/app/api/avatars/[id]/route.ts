import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { deleteAvatar, getAvatar, updateAvatar } from "@/lib/avatars";

// Edits an avatar (same fields as creating one).
export async function PATCH(req: Request, ctx: RouteContext<"/api/avatars/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { id } = await ctx.params;
  if (!(await getAvatar(user, id))) return NextResponse.json({ error: "Avatar not found" }, { status: 404 });
  try {
    const avatar = await updateAvatar(id, await req.json().catch(() => null));
    return NextResponse.json({ avatar: { id: avatar.id } });
  } catch (e) {
    return errorResponse(e);
  }
}

// Deletes an avatar.
export async function DELETE(_req: Request, ctx: RouteContext<"/api/avatars/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { id } = await ctx.params;
  const a = await getAvatar(user, id);
  if (!a) return NextResponse.json({ error: "Avatar not found" }, { status: 404 });
  await deleteAvatar(id);
  return new NextResponse(null, { status: 204 });
}
