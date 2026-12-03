import { NextResponse } from "next/server";
import { createSession, listSessions } from "@/lib/agent";
import { getCurrentUser } from "@/lib/auth";

// GET: your assistant chats (newest first). POST: start a new one.
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json({ sessions: await listSessions(user) });
}

export async function POST() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const s = await createSession(user);
  return NextResponse.json({ session: { id: s.id, title: s.title } }, { status: 201 });
}
