import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { runApp } from "@/lib/apps";
import { getCurrentUser } from "@/lib/auth";

// { values: { inputId: value } } → every step's generation (chained steps start later).
export async function POST(req: Request, ctx: RouteContext<"/api/apps/[slug]/run">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { slug } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { values?: unknown } | null;
  try {
    return NextResponse.json(await runApp(user, slug, body?.values), { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
