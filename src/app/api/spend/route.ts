import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { spendSummary } from "@/lib/budget";

// GET: what's been spent today (UTC), for the sidebar's Spending row.
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { todayMicros } = await spendSummary();
  return NextResponse.json({ todayMicros });
}
