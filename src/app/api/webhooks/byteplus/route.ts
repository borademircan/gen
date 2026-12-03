import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, schema } from "@/db";
import { enqueuePoll } from "@/lib/queue";

// BytePlus POSTs the task object here when its status changes. The payload is NOT trusted:
// it only triggers an immediate status check, which the worker does against BytePlus's API.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { id?: unknown } | null;
  const taskId = typeof body?.id === "string" ? body.id : null;
  if (!taskId) return NextResponse.json({ ok: false }, { status: 400 });

  const [gen] = await db()
    .select({ id: schema.generations.id })
    .from(schema.generations)
    .where(and(eq(schema.generations.providerJobId, taskId), eq(schema.generations.status, "running")));
  if (gen) await enqueuePoll(gen.id, 0, 0, `webhook-${Date.now()}`);
  return NextResponse.json({ ok: true });
}
