import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { getGenerationView } from "@/lib/generations";
import { createBridgeScene } from "@/lib/studio";

// POST { after, modelId, prompt, duration, resolution?, generateAudio? }: generates a scene between
// scene `after` and the next one, starting on the first's last frame and ending on the second's first.
export async function POST(req: Request, ctx: RouteContext<"/api/studio/[id]/bridge">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const body = await req.json().catch(() => null);
    const { project, generation } = await createBridgeScene(user, (await ctx.params).id, body);
    return NextResponse.json({ project, generation: await getGenerationView(generation.id) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
