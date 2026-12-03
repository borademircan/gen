import { NextResponse } from "next/server";
import { getSession } from "@/lib/agent";
import { getCurrentUser } from "@/lib/auth";

// One chat with its messages and quotes. Chats are private to the person who started them.
export async function GET(_req: Request, ctx: RouteContext<"/api/agent/sessions/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const session = await getSession(user, (await ctx.params).id);
  if (!session) return NextResponse.json({ error: "Chat not found" }, { status: 404 });
  return NextResponse.json({ session });
}
