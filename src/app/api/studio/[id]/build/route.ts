import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getStudioProject } from "@/lib/studio";
import { getVideoBuild } from "@/lib/studio-agents";
import { liveStream } from "@/lib/live-stream";

// GET: the live state of a team of agents editing this video ({ build: null } when none is going on).
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { id } = await params;
  if (!(await getStudioProject(user, id))) return NextResponse.json({ error: "Video not found" }, { status: 404 });
  if (new URL(req.url).searchParams.get("stream") === "1") return liveStream(() => getVideoBuild(id), (b) => !b || b.phase === "done" || b.phase === "failed");
  return NextResponse.json({ build: getVideoBuild(id) }, { headers: { "cache-control": "no-store" } });
}
