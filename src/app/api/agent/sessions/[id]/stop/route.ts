import { NextResponse } from "next/server";
import { stopTurn } from "@/lib/agent";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";

// POST: stop the reply being written in one of your own chats. { stopped: false } if none was running.
// The turn saves what it had and a "Stopped." note, and the chat can carry on from there.
export async function POST(_req: Request, ctx: RouteContext<"/api/agent/sessions/[id]/stop">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    return NextResponse.json({ stopped: await stopTurn(user, (await ctx.params).id) });
  } catch (e) {
    return errorResponse(e);
  }
}
