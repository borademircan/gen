import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { getGenerationView } from "@/lib/generations";
import { deleteStudioProject, getStudioProject, saveStudioProject } from "@/lib/studio";

// GET: the project as saved (generated scenes and voices that are done are filled in), and the jobs it still waits on.
export async function GET(_req: Request, ctx: RouteContext<"/api/studio/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const project = await getStudioProject(user, (await ctx.params).id);
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  // Clips, voices and music still being made, so the editor can follow them.
  const ids = [
    ...project.timeline.scenes.flatMap((s) => (s.type === "gen" ? [s.generationId] : [])),
    ...project.timeline.sounds.flatMap((s) => (!s.assetId && s.generationId ? [s.generationId] : [])),
  ];
  const generating = (await Promise.all(ids.map((g) => getGenerationView(g)))).filter(Boolean);
  return NextResponse.json({ project, generating });
}

// PATCH { name?, timeline? }: save the project. DELETE: remove it (its renders stay in the library).
export async function PATCH(req: Request, ctx: RouteContext<"/api/studio/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = await req.json().catch(() => null);
  try {
    const p = await saveStudioProject(user, (await ctx.params).id, body ?? {});
    return NextResponse.json({ project: { id: p.id, name: p.name, updatedAt: p.updatedAt } });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/studio/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    await deleteStudioProject(user, (await ctx.params).id);
    return new NextResponse(null, { status: 204 });
  } catch (e) {
    return errorResponse(e);
  }
}
