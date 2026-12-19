import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { createThreePage, listThreePages } from "@/lib/three/pages";

// GET: your 3D pages, newest first. POST { prompt }: a new interactive 3D page (written in the background).
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json({ pages: await listThreePages(user) });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { prompt?: unknown } | null;
  try {
    return NextResponse.json({ page: await createThreePage(user, body ?? {}) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
