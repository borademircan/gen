import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { newYoutubePlaylist, youtubePlaylists } from "@/lib/social/playlists";

// GET ?accountId=: a connected YouTube channel's playlists. POST { accountId, title, privacy? }: makes a new one.
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const accountId = new URL(req.url).searchParams.get("accountId") ?? "";
    return NextResponse.json({ playlists: await youtubePlaylists(user, accountId) }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const body = (await req.json().catch(() => ({}))) as { accountId?: unknown; title?: unknown; privacy?: unknown };
    const playlist = await newYoutubePlaylist(user, String(body.accountId ?? ""), body.title, body.privacy);
    return NextResponse.json({ playlist }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
