import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, schema } from "@/db";
import { getCurrentUser } from "@/lib/auth";
import { setChatViewing } from "@/lib/chat-presence";

// POST { viewing }: this chat is (or stopped being) open on the person's screen, so a reply that
// finishes while they're looking at it doesn't also make a notification.
export async function POST(req: Request, ctx: RouteContext<"/api/agent/sessions/[id]/viewing">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Chat not found" }, { status: 404 });
  const [own] = await db()
    .select({ id: schema.agentSessions.id })
    .from(schema.agentSessions)
    .where(and(eq(schema.agentSessions.id, id), eq(schema.agentSessions.userId, user.id)));
  if (!own) return NextResponse.json({ error: "Chat not found" }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as { viewing?: unknown };
  setChatViewing(id, body.viewing !== false);
  return NextResponse.json({ ok: true });
}
