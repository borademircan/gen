import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { deleteSkill, updateSkill } from "@/lib/skills";

// PATCH { name?, command?, description?, steps? }: changes a skill. DELETE: removes it.
export async function PATCH(req: Request, ctx: RouteContext<"/api/skills/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    return NextResponse.json({ skill: await updateSkill(user, (await ctx.params).id, await req.json().catch(() => null)) });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/skills/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    await deleteSkill(user, (await ctx.params).id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
