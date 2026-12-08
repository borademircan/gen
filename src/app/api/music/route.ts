import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { getGenerationView } from "@/lib/generations";
import { createSong } from "@/lib/music";

// POST { mode: "simple", description, instrumental } or
//      { mode: "custom", style, lyrics?, title?, instrumental, vocalGender?, lengthS }: starts a Suno song.
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const generation = await createSong(user, await req.json().catch(() => null));
    return NextResponse.json({ generation: await getGenerationView(generation.id) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
