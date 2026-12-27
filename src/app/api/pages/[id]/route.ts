import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { changeWebPage, deleteWebPage, getWebPage } from "@/lib/webpages/pages";

// GET: the page's status. POST { instruction, quality?, rounds? }: a new page with that change. DELETE: remove it (with ?versions=all, every version of it).
export async function GET(_req: Request, ctx: RouteContext<"/api/pages/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const page = await getWebPage(user, (await ctx.params).id);
  if (!page) return NextResponse.json({ error: "Page not found" }, { status: 404 });
  return NextResponse.json({ page });
}

export async function POST(req: Request, ctx: RouteContext<"/api/pages/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as unknown;
  try {
    return NextResponse.json({ page: await changeWebPage(user, (await ctx.params).id, body ?? {}) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(req: Request, ctx: RouteContext<"/api/pages/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    // ?versions=all: the page with every version in its line.
    await deleteWebPage(user, (await ctx.params).id, { allVersions: new URL(req.url).searchParams.get("versions") === "all" });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
