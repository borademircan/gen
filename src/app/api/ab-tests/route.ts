import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { createTest, listTests } from "@/lib/ab-tests";

// GET: your A/B tests, newest first, with their pairs and results. POST: a new test
// { name, question?, platform, kind, aLabel, bLabel, metric, better?, readAfterHours?, pairs: [{ episodeA, episodeB? }] }.
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json({ tests: await listTests(user) });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    return NextResponse.json({ test: await createTest(user, await req.json().catch(() => null)) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
