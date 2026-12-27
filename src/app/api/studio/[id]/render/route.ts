import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { getGenerationView } from "@/lib/generations";
import { renderStudioProject } from "@/lib/studio";

// POST: render the project as last saved. Returns the new video job. Body { carousel: true }: one
// clip per scene instead of one video (a video carousel's slides).
export async function POST(req: Request, ctx: RouteContext<"/api/studio/[id]/render">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const body = (await req.json().catch(() => ({}))) as { carousel?: unknown } | null;
    const gen = await renderStudioProject(user, (await ctx.params).id, { carousel: body?.carousel === true });
    return NextResponse.json({ generation: await getGenerationView(gen.id) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
