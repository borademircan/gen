import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { setFiled } from "@/lib/folders";

// PUT { kind: "generation" | "design" | "studio", id, on }: put a library item, or one of your designs or Studio videos, in this project or folder (on: true), or take it out.
export async function PUT(req: Request, ctx: RouteContext<"/api/folders/[id]/filed">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { kind?: unknown; id?: unknown; on?: unknown } | null;
  const kind = body?.kind === "generation" || body?.kind === "design" || body?.kind === "studio" ? body.kind : null;
  if (!kind) return NextResponse.json({ error: "Unknown item" }, { status: 400 });
  try {
    await setFiled(user, (await ctx.params).id, kind, typeof body?.id === "string" ? body.id : "", body?.on !== false);
    return new NextResponse(null, { status: 204 });
  } catch (e) {
    return errorResponse(e);
  }
}
