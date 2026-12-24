import { NextResponse } from "next/server";
import { InputError } from "@/lib/generations";
import { importLinkedIn } from "@/lib/social/stats";
import { openAnalyticsLink } from "@/lib/social/link";

const MAX = 5 * 1024 * 1024;

// Where an agent sends the file it exported from LinkedIn. No sign-in: the link is signed for one person
// and ends after 15 minutes (lib/social/link.ts; the linkedin_analytics_upload tool hands it out).
export async function POST(req: Request, ctx: RouteContext<"/api/social/analytics/[key]">) {
  const userId = openAnalyticsLink((await ctx.params).key);
  if (!userId) return NextResponse.json({ error: "This link has ended. Ask for a new one." }, { status: 404 });
  if (!(Number(req.headers.get("content-length")) <= MAX)) return NextResponse.json({ error: "That file is too big" }, { status: 413 });
  try {
    return NextResponse.json(await importLinkedIn(userId, new Uint8Array(await req.arrayBuffer())));
  } catch (e) {
    if (e instanceof InputError) return NextResponse.json({ error: e.message }, { status: 400 });
    console.error("[social] importing LinkedIn's export failed", e);
    return NextResponse.json({ error: "That failed on the server" }, { status: 500 });
  }
}
