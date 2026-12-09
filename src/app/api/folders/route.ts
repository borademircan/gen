import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { createFolder } from "@/lib/folders";

// POST { name, parentId? }: a new project, or a folder inside the project `parentId`.
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { name?: unknown; parentId?: unknown } | null;
  try {
    const f = await createFolder(user, typeof body?.name === "string" ? body.name : "", typeof body?.parentId === "string" ? body.parentId : null);
    return NextResponse.json({ folder: { id: f.id, name: f.name, parentId: f.parentId } }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
