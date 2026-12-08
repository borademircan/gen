import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { jobActivity } from "@/lib/generations";

// The signed-in person's running and just-finished jobs, polled by the "job finished" alerts.
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json({ jobs: await jobActivity(user.id) }, { headers: { "cache-control": "no-store" } });
}
