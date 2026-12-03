import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { deleteAvatar, getAvatar } from "@/lib/avatars";

// Deletes an avatar.
export async function DELETE(_req: Request, ctx: RouteContext<"/api/avatars/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { id } = await ctx.params;
  const a = await getAvatar(id);
  if (!a) return NextResponse.json({ error: "Avatar not found" }, { status: 404 });
  await deleteAvatar(id);
  return new NextResponse(null, { status: 204 });
}
