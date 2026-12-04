import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { createCanvas, listCanvases } from "@/lib/canvases";

// GET: your boards (newest first). POST { name? }: a new, empty board.
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const rows = await listCanvases(user);
  return NextResponse.json({ canvases: rows.map((c) => ({ id: c.id, name: c.name, updatedAt: c.updatedAt.toISOString(), nodes: c.graph.nodes.length })) });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { name?: string } | null;
  const c = await createCanvas(user, body?.name);
  return NextResponse.json({ canvas: { id: c.id, name: c.name } }, { status: 201 });
}
