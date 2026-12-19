import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { claudeQuality, setClaudeQuality } from "@/lib/claude-quality";
import { isClaudeQuality } from "@/lib/claude-quality-shared";

// GET: Gen's Fast / Best setting. PUT { quality: "fast" | "best" }: change it (everything Claude writes follows it).
export async function GET() {
  if (!(await getCurrentUser())) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json({ quality: await claudeQuality() });
}

export async function PUT(req: Request) {
  if (!(await getCurrentUser())) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { quality?: unknown } | null;
  if (!isClaudeQuality(body?.quality)) return NextResponse.json({ error: "Choose fast or best" }, { status: 400 });
  await setClaudeQuality(body.quality);
  return NextResponse.json({ quality: body.quality });
}
