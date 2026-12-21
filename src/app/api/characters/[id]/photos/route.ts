import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { addPhotos, getCharacter } from "@/lib/characters";

// Adds photos to a character (multipart "photos").
export async function POST(req: Request, ctx: RouteContext<"/api/characters/[id]/photos">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { id } = await ctx.params;
  const c = await getCharacter(user, id);
  if (!c) return NextResponse.json({ error: "Character not found" }, { status: 404 });
  const form = await req.formData().catch(() => null);
  const files = (form?.getAll("photos") ?? []).filter((f): f is File => f instanceof File);
  try {
    return NextResponse.json({ added: await addPhotos(user, id, files) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
