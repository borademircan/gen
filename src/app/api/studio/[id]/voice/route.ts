import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { getGenerationView } from "@/lib/generations";
import { addVoiceSound } from "@/lib/studio";

// POST { text, voiceModelId, voice, speed?, start? }: speak the script and put it on the sound track
// at `start` seconds. Returns { project, generation } (the voice is ready when the generation is).
export async function POST(req: Request, ctx: RouteContext<"/api/studio/[id]/voice">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const body = await req.json().catch(() => null);
    const { project, generation } = await addVoiceSound(user, (await ctx.params).id, body);
    return NextResponse.json({ project, generation: await getGenerationView(generation.id) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
