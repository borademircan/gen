import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { createBlenderModel, createThreePage, listThreePages } from "@/lib/three/pages";

// GET: your 3D pages, newest first. POST { prompt }: a new interactive 3D page; { engine: "blender", prompt }: a Blender model (both made in the background).
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json({ pages: await listThreePages(user) });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { prompt?: unknown; engine?: unknown } | null;
  try {
    const page = body?.engine === "blender" ? await createBlenderModel(user, body) : await createThreePage(user, body ?? {});
    return NextResponse.json({ page }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
