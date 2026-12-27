import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { deleteTest, getTest, updateTest } from "@/lib/ab-tests";

// GET: one test. PATCH: change it (the deciding metric only until its first post is out). DELETE: remove it.
export async function GET(_req: Request, ctx: RouteContext<"/api/ab-tests/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const test = await getTest(user, (await ctx.params).id);
  return test ? NextResponse.json({ test }) : NextResponse.json({ error: "Test not found" }, { status: 404 });
}

export async function PATCH(req: Request, ctx: RouteContext<"/api/ab-tests/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    return NextResponse.json({ test: await updateTest(user, (await ctx.params).id, await req.json().catch(() => null)) });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/ab-tests/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    await deleteTest(user, (await ctx.params).id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
