import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { errorResponse } from "@/lib/api-errors";
import { createCanvas, listCanvases } from "@/lib/canvases";

// GET: your boards (newest first). POST { name?, template? }: a new board, empty or from a template.
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const rows = await listCanvases(user);
  return NextResponse.json({ canvases: rows.map((c) => ({ id: c.id, name: c.name, updatedAt: c.updatedAt.toISOString(), nodes: c.graph.nodes.length })) });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { name?: string; template?: string } | null;
  try {
    const c = await createCanvas(user, { name: body?.name, template: body?.template });
    return NextResponse.json({ canvas: { id: c.id, name: c.name } }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
