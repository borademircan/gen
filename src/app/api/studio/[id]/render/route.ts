import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { getGenerationView } from "@/lib/generations";
import { renderStudioProject } from "@/lib/studio";

// POST: render the project as last saved. Returns the new video job.
export async function POST(_req: Request, ctx: RouteContext<"/api/studio/[id]/render">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const gen = await renderStudioProject(user, (await ctx.params).id);
    return NextResponse.json({ generation: await getGenerationView(gen.id) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
