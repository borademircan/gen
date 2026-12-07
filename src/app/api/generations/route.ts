import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { createImageGeneration, createVideoGeneration, deleteFailedGenerations, getGenerationView, recentGenerations } from "@/lib/generations";

// DELETE ?status=failed: remove every failed item and its files. Returns { deleted, skipped }.
export async function DELETE(req: Request) {
  if (!(await getCurrentUser())) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (new URL(req.url).searchParams.get("status") !== "failed") {
    return NextResponse.json({ error: "Only failed items can be deleted in bulk" }, { status: 400 });
  }
  try {
    return NextResponse.json(await deleteFailedGenerations());
  } catch (e) {
    return errorResponse(e);
  }
}

// GET: recent generations. POST: start a new image or video generation.
export async function GET() {
  if (!(await getCurrentUser())) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json({ generations: await recentGenerations(48) });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const body = await req.json().catch(() => null);
  try {
    // { kind: "video", ... } for video; anything else is treated as an image request.
    const gen =
      body?.kind === "video" ? await createVideoGeneration(user, body) : await createImageGeneration(user, body);
    return NextResponse.json({ generation: await getGenerationView(gen.id) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
