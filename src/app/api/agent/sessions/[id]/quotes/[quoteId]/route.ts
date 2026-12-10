import { NextResponse } from "next/server";
import { dismissQuote } from "@/lib/agent";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";

// DELETE: take away a quote that hasn't run, in one of your own chats, so it can't be approved.
export async function DELETE(_req: Request, ctx: RouteContext<"/api/agent/sessions/[id]/quotes/[quoteId]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const { id, quoteId } = await ctx.params;
    await dismissQuote(user, id, quoteId);
    return new NextResponse(null, { status: 204 });
  } catch (e) {
    return errorResponse(e);
  }
}
