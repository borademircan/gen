import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { getGenerationView, voicePreview } from "@/lib/generations";

// { voiceModelId, voice } → the (cached) sample for that voice.
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { voiceModelId?: string; voice?: string } | null;
  try {
    const gen = await voicePreview(user, String(body?.voiceModelId ?? ""), String(body?.voice ?? ""));
    return NextResponse.json({ generation: await getGenerationView(gen.id) });
  } catch (e) {
    return errorResponse(e);
  }
}
