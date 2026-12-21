import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { getAvatar } from "@/lib/avatars";
import { writeScript } from "@/lib/script-writer";

// { idea, seconds, avatarId? } → { script }. Uses Claude; the cost is recorded in the spend ledger.
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { idea?: string; seconds?: number; avatarId?: string } | null;
  const seconds = [15, 20, 30].includes(Number(body?.seconds)) ? Number(body?.seconds) : 20;
  try {
    const avatar = body?.avatarId ? await getAvatar(user, body.avatarId) : null;
    const persona = avatar ? { name: avatar.name, bio: avatar.bio, tone: avatar.tone, style: avatar.style } : { name: "the presenter" };
    return NextResponse.json({ script: await writeScript(String(body?.idea ?? ""), persona, seconds) });
  } catch (e) {
    return errorResponse(e);
  }
}
