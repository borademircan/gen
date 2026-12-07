import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { cancelGeneration } from "@/lib/generations";

// Stops a queued or running job (and the jobs waiting on it).
export async function POST(_req: Request, ctx: RouteContext<"/api/generations/[id]/cancel">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    await cancelGeneration((await ctx.params).id);
    return new NextResponse(null, { status: 204 });
  } catch (e) {
    return errorResponse(e);
  }
}
