import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { createDesign, listDesigns } from "@/lib/design";
import { buildDesignWithAgents } from "@/lib/design-team";

// GET: your designs, last changed first. POST { name?, doc? }: a new design (empty 9:16 without a doc);
// POST { prompt, agents, size?, pages? }: a new design drawn live by a team of that many agents.
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json({ designs: await listDesigns(user) });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { name?: unknown; doc?: unknown; agents?: unknown } | null;
  try {
    if (typeof body?.agents === "number") return NextResponse.json({ design: await buildDesignWithAgents(user, body) }, { status: 201 });
    return NextResponse.json({ design: await createDesign(user, body ?? {}) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
