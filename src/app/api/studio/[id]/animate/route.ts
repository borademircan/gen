import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { getGenerationView } from "@/lib/generations";
import { animateScene } from "@/lib/studio";

// POST { index, modelId, prompt, duration, resolution?, generateAudio? }: storyboard: animate image
// scene `index` into a clip that starts on that image. Returns { project, generation }.
export async function POST(req: Request, ctx: RouteContext<"/api/studio/[id]/animate">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const body = await req.json().catch(() => null);
    const { project, generation } = await animateScene(user, (await ctx.params).id, body);
    return NextResponse.json({ project, generation: await getGenerationView(generation.id) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
