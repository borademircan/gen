import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { createAnimationEdit, getGenerationView } from "@/lib/generations";

// A new version of an animation: Claude changes one scene (or the whole video) as asked.
export async function POST(req: Request, ctx: RouteContext<"/api/generations/[id]/edit">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const body = await req.json().catch(() => ({}));
    const gen = await createAnimationEdit(user, (await ctx.params).id, body);
    return NextResponse.json({ generation: await getGenerationView(gen.id) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
