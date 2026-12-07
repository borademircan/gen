import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { createEdit, getGenerationView } from "@/lib/generations";

// A new version: an animation with one scene changed by Claude, or an image revised or inpainted.
export async function POST(req: Request, ctx: RouteContext<"/api/generations/[id]/edit">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const body = await req.json().catch(() => ({}));
    const gen = await createEdit(user, (await ctx.params).id, body);
    return NextResponse.json({ generation: await getGenerationView(gen.id) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
