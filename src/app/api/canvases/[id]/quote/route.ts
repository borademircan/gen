import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { quoteCanvas } from "@/lib/canvases";

// { mode: "all" } or { mode: "node" | "from", nodeId } → the jobs a run would start and their
// estimated cost, plus the nodes it would reuse. Creates nothing. Uses the saved board.
export async function POST(req: Request, ctx: RouteContext<"/api/canvases/[id]/quote">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const scope = await req.json().catch(() => null);
  try {
    return NextResponse.json(await quoteCanvas(user, (await ctx.params).id, scope));
  } catch (e) {
    return errorResponse(e);
  }
}
