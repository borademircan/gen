import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { runCanvas } from "@/lib/canvases";

// Same scope as /quote; starts the jobs and returns each node's result (live status via
// /api/generations/[id]/events). Only call after the person confirmed the quote.
export async function POST(req: Request, ctx: RouteContext<"/api/canvases/[id]/run">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const scope = await req.json().catch(() => null);
  try {
    return NextResponse.json(await runCanvas(user, (await ctx.params).id, scope));
  } catch (e) {
    return errorResponse(e);
  }
}
