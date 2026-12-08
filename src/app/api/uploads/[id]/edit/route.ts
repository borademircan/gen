import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { createUploadEdit, getGenerationView } from "@/lib/generations";

// A new image made from an uploaded one, revised or inpainted. It's saved as an ordinary result.
// (The proxy skips /api/uploads, so the session is checked here.)
export async function POST(req: Request, ctx: RouteContext<"/api/uploads/[id]/edit">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const body = await req.json().catch(() => ({}));
    const gen = await createUploadEdit(user, (await ctx.params).id, body);
    return NextResponse.json({ generation: await getGenerationView(gen.id) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
