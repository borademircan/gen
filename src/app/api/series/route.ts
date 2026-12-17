import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { createSeries, listSeries } from "@/lib/calendar";

// GET: your series with their episodes. POST { name, description?, color? }: a new series.
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json({ series: await listSeries(user) });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    return NextResponse.json({ series: await createSeries(user, await req.json().catch(() => null)) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
