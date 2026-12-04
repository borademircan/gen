import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { startTraining } from "@/lib/training";

// Starts LoRA training for a character: { steps: 500 | 1000 | 2000 }. Owners only (checked in startTraining).
export async function POST(req: Request, ctx: RouteContext<"/api/characters/[id]/train">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { steps?: unknown } | null;
  try {
    const gen = await startTraining(user, id, Number(body?.steps));
    return NextResponse.json({ generationId: gen.id }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
