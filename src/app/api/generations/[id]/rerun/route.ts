import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { getGenerationView, rerunGeneration } from "@/lib/generations";

// Runs a generation again with the same settings. Charged and capped like a new one.
export async function POST(_req: Request, ctx: RouteContext<"/api/generations/[id]/rerun">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { id } = await ctx.params;
  try {
    const gen = await rerunGeneration(user, id);
    return NextResponse.json({ generation: await getGenerationView(gen.id) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
