import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { createSpeechGeneration, getGenerationView } from "@/lib/generations";

// Voice page: { text, voiceModelId, voice, speed, stability?, similarity?, style? } → a speech job.
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = await req.json().catch(() => null);
  try {
    const gen = await createSpeechGeneration(user, body);
    return NextResponse.json({ generation: await getGenerationView(gen.id) });
  } catch (e) {
    return errorResponse(e);
  }
}
