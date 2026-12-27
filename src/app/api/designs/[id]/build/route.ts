import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDesign } from "@/lib/design";
import { getDesignBuild } from "@/lib/design-agents";
import { liveStream } from "@/lib/live-stream";

// GET: the live state of a team of agents drawing this design ({ build: null } when none is going on);
// with ?stream=1, a stream of it (server-sent events) that sends each change.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { id } = await params;
  if (!(await getDesign(user, id))) return NextResponse.json({ error: "Design not found" }, { status: 404 });
  if (new URL(req.url).searchParams.get("stream") === "1") return liveStream(() => getDesignBuild(id), (b) => !b || b.phase === "done" || b.phase === "failed");
  return NextResponse.json({ build: getDesignBuild(id) }, { headers: { "cache-control": "no-store" } });
}
