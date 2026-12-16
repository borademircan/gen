import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { exportDesign } from "@/lib/design";
import { getGenerationView } from "@/lib/generations";

// POST: export the design as last saved to a PNG in the library. Returns the new image job.
export async function POST(_req: Request, ctx: RouteContext<"/api/designs/[id]/export">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const gen = await exportDesign(user, (await ctx.params).id);
    return NextResponse.json({ generation: await getGenerationView(gen.id) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
