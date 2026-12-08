import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, schema } from "@/db";
import { enqueuePoll } from "@/lib/queue";

// sunoapi.org POSTs here as a song's stages finish. The payload is NOT trusted: it only triggers
// an immediate status check, which the worker does against sunoapi.org's API.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { data?: { task_id?: unknown; taskId?: unknown } } | null;
  const id = body?.data?.task_id ?? body?.data?.taskId;
  const taskId = typeof id === "string" ? id : null;
  if (!taskId) return NextResponse.json({ ok: false }, { status: 400 });

  const [gen] = await db()
    .select({ id: schema.generations.id })
    .from(schema.generations)
    .where(and(eq(schema.generations.providerJobId, taskId), eq(schema.generations.status, "running")));
  if (gen) await enqueuePoll(gen.id, 0, 0, `webhook-${Date.now()}`);
  return NextResponse.json({ ok: true });
}
