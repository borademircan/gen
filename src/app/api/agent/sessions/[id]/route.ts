import { NextResponse } from "next/server";
import { deleteSession, getSession } from "@/lib/agent";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";

// GET: one chat with its messages and quotes. DELETE: remove it. Chats are private to the person who started them.
export async function GET(_req: Request, ctx: RouteContext<"/api/agent/sessions/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const session = await getSession(user, (await ctx.params).id);
  if (!session) return NextResponse.json({ error: "Chat not found" }, { status: 404 });
  return NextResponse.json({ session });
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/agent/sessions/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    await deleteSession(user, (await ctx.params).id);
    return new NextResponse(null, { status: 204 });
  } catch (e) {
    return errorResponse(e);
  }
}
