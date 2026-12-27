import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { createStudioProject } from "@/lib/studio";
import { buildStudioWithAgents } from "@/lib/studio-team";

// POST { name? }: a new, empty Studio project. POST { prompt, agents, ratio?, seconds? }: a new video
// edited live by a team of that many agents.
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { name?: string; agents?: unknown } | null;
  try {
    if (typeof body?.agents === "number") {
      const p = await buildStudioWithAgents(user, body);
      return NextResponse.json({ project: { id: p.id, name: p.name } }, { status: 201 });
    }
    const p = await createStudioProject(user, typeof body?.name === "string" ? body.name : undefined);
    return NextResponse.json({ project: { id: p.id, name: p.name } }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
