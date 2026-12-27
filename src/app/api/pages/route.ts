import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { buildWebPageWithAgents, createWebPage, listWebPages } from "@/lib/webpages/pages";

// GET: your pages, newest first. POST { prompt, quality?, rounds?, agents? }: a new webpage (written in the
// background); with `agents` (a number), built live by a team of that many agents.
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json({ pages: await listWebPages(user) });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as unknown;
  try {
    const withAgents = typeof (body as { agents?: unknown } | null)?.agents === "number";
    return NextResponse.json({ page: await (withAgents ? buildWebPageWithAgents : createWebPage)(user, body ?? {}) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
