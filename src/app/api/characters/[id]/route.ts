import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { errorResponse } from "@/lib/api-errors";
import { deleteCharacter, getCharacter, setSeedanceAssets } from "@/lib/characters";

// Deletes a character and its reference photos.
export async function DELETE(_req: Request, ctx: RouteContext<"/api/characters/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { id } = await ctx.params;
  const c = await getCharacter(id);
  if (!c) return NextResponse.json({ error: "Character not found" }, { status: 404 });
  await deleteCharacter(id);
  return new NextResponse(null, { status: 204 });
}

// { seedanceAssetIds: string[] } → saves the character's BytePlus real-human asset ids.
export async function PATCH(req: Request, ctx: RouteContext<"/api/characters/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { seedanceAssetIds?: unknown } | null;
  try {
    const ids = await setSeedanceAssets((await ctx.params).id, body?.seedanceAssetIds ?? []);
    return NextResponse.json({ seedanceAssetIds: ids });
  } catch (e) {
    return errorResponse(e);
  }
}
