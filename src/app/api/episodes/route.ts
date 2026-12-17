import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { createEpisode } from "@/lib/calendar";

// POST { seriesId, title?, publishOn? }: a new episode at the end of the series.
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    return NextResponse.json({ episode: await createEpisode(user, await req.json().catch(() => null)) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
