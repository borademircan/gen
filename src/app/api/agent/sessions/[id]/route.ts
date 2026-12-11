import { NextResponse } from "next/server";
import { z } from "zod";
import { deleteSession, getSession, olderMessages } from "@/lib/agent";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";

// GET: one chat with its newest messages and its quotes, or with ?before=<message id> the messages just before that one.
// DELETE: remove it. Chats are private to the person who started them.
export async function GET(req: Request, ctx: RouteContext<"/api/agent/sessions/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { id } = await ctx.params;
  const before = new URL(req.url).searchParams.get("before");
  if (before) {
    const page = z.string().uuid().safeParse(before).success ? await olderMessages(user, id, before) : null;
    return page ? NextResponse.json(page) : NextResponse.json({ error: "Chat not found" }, { status: 404 });
  }
  const session = await getSession(user, id);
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
