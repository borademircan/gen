import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { draftCaptions } from "@/lib/calendar";

// POST { platform: "youtube" | "linkedin" }: Claude drafts that platform's caption. Nothing is saved.
export async function POST(req: Request, ctx: RouteContext<"/api/episodes/[id]/captions">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { platform?: unknown } | null;
  try {
    return NextResponse.json({ fields: await draftCaptions(user, (await ctx.params).id, body?.platform) });
  } catch (e) {
    return errorResponse(e);
  }
}
