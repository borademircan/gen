import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { getGenerationView } from "@/lib/generations";
import { addMusicSound } from "@/lib/studio";

// POST { brief, lengthS, startS?, volume?, engine?, vocals?, lyrics?, title? }: make music to a brief and put it on the music lane
// at `startS` seconds. Returns { project, generation } (the music is ready when the generation is).
export async function POST(req: Request, ctx: RouteContext<"/api/studio/[id]/music">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const body = await req.json().catch(() => null);
    const { project, generation } = await addMusicSound(user, (await ctx.params).id, body);
    return NextResponse.json({ project, generation: await getGenerationView(generation.id) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
