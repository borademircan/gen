import { NextResponse } from "next/server";
import { appPage, createSession, latestSessionOn, listSessions } from "@/lib/agent";
import { getCurrentUser } from "@/lib/auth";

// GET: your assistant chats (newest first), or with ?page= the last one started on that page (null if none).
// POST { page? }: start a new one.
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const page = appPage(new URL(req.url).searchParams.get("page"));
  if (page) return NextResponse.json({ session: await latestSessionOn(user, page) });
  return NextResponse.json({ sessions: await listSessions(user) });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { page?: unknown } | null;
  const s = await createSession(user, appPage(body?.page));
  return NextResponse.json({ session: { id: s.id, title: s.title } }, { status: 201 });
}
