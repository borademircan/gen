import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { enterResult } from "@/lib/ab-tests";

// POST { pairId, side, values: { metric: number | null } }: numbers typed in for one side. Only missing
// ones are filled; each is marked as entered by hand.
export async function POST(req: Request, ctx: RouteContext<"/api/ab-tests/[id]/results">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    return NextResponse.json({ test: await enterResult(user, (await ctx.params).id, await req.json().catch(() => null)) });
  } catch (e) {
    return errorResponse(e);
  }
}
