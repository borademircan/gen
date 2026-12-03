import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, schema } from "@/db";
import { enqueuePoll } from "@/lib/queue";

// fal calls this when a job finishes. The payload is NOT trusted (no signature check yet):
// it only triggers an immediate status check, which the worker does against fal's API.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { request_id?: unknown } | null;
  const requestId = typeof body?.request_id === "string" ? body.request_id : null;
  if (!requestId) return NextResponse.json({ ok: false }, { status: 400 });

  const [gen] = await db()
    .select({ id: schema.generations.id })
    .from(schema.generations)
    .where(and(eq(schema.generations.providerJobId, requestId), eq(schema.generations.status, "running")));
  if (gen) await enqueuePoll(gen.id, 0, 0, "webhook");
  return NextResponse.json({ ok: true });
}
