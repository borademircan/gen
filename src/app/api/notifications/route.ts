import { NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { listNotifications, markNotifications } from "@/lib/notifications";
import { NOTIFICATION_KINDS } from "@/lib/notifications-shared";

const kind = z.enum(NOTIFICATION_KINDS).optional();

// GET ?kind=&unread=1&before=<iso>&limit=: the newest notifications, with unread counts per kind.
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const q = new URL(req.url).searchParams;
    const k = kind.safeParse(q.get("kind") || undefined);
    const before = q.get("before") ? new Date(q.get("before")!) : undefined;
    const page = await listNotifications(user, {
      kind: k.success ? k.data : undefined,
      unread: q.get("unread") === "1",
      before: before && !Number.isNaN(before.getTime()) ? before : undefined,
      limit: Number(q.get("limit")) || 10,
    });
    return NextResponse.json(page, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}

const mark = z.object({ ids: z.array(z.string()).max(200).optional(), kind, all: z.boolean().optional(), read: z.boolean() });

// PATCH { ids? | kind? | all?, read }: marks notifications read or unread. Returns the new unread counts.
export async function PATCH(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const body = mark.safeParse(await req.json().catch(() => null));
    if (!body.success) return NextResponse.json({ error: "Say which notifications, and read or unread" }, { status: 400 });
    const { read, ...which } = body.data;
    return NextResponse.json({ unread: await markNotifications(user, which, read) });
  } catch (e) {
    return errorResponse(e);
  }
}
