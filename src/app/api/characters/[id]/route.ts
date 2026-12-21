import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { errorResponse } from "@/lib/api-errors";
import { getCharacter, setSeedanceAssets, setSubject, trashCharacter } from "@/lib/characters";

// Moves a character to the trash (Characters → Trash restores it or deletes it for good).
export async function DELETE(_req: Request, ctx: RouteContext<"/api/characters/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { id } = await ctx.params;
  const c = await getCharacter(user, id);
  if (!c) return NextResponse.json({ error: "Character not found" }, { status: 404 });
  await trashCharacter(id);
  return new NextResponse(null, { status: 204 });
}

// { seedanceAssetIds: string[] } → saves the character's BytePlus real-human asset ids.
// { subject: "woman" | "man" | "person" | null } → saves what the person is (used in LoRA prompts).
export async function PATCH(req: Request, ctx: RouteContext<"/api/characters/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { seedanceAssetIds?: unknown; subject?: unknown } | null;
  try {
    if (body && "subject" in body) return NextResponse.json({ subject: await setSubject(user, (await ctx.params).id, body.subject) });
    const ids = await setSeedanceAssets(user, (await ctx.params).id, body?.seedanceAssetIds ?? []);
    return NextResponse.json({ seedanceAssetIds: ids });
  } catch (e) {
    return errorResponse(e);
  }
}
