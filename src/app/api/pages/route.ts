import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { createWebPage, listWebPages } from "@/lib/webpages/pages";

// GET: your pages, newest first. POST { prompt, quality?, rounds? }: a new webpage (written in the background).
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json({ pages: await listWebPages(user) });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as unknown;
  try {
    return NextResponse.json({ page: await createWebPage(user, body ?? {}) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
