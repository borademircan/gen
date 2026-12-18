import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { createSkill, listSkills } from "@/lib/skills";

// GET: your skills (the chat box's slash menu). POST { name, command?, description?, steps? }: a new skill.
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json({ skills: await listSkills(user) });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    return NextResponse.json({ skill: await createSkill(user, await req.json().catch(() => null)) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
