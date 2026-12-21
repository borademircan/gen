import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { models } from "@/db/schema";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { getAvatar } from "@/lib/avatars";
import { optimizeScript, voiceTakesTags } from "@/lib/script-writer";

// { script, voiceModelId?, avatarId? } → { script, tags }. Claude rewrites the script to sound spoken;
// with an ElevenLabs model that takes audio tags (v3, v4, v4 Turbo) it also adds a few tags.
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { script?: string; voiceModelId?: string; avatarId?: string } | null;
  try {
    const avatar = body?.avatarId ? await getAvatar(user, body.avatarId) : null;
    const voiceModelId = avatar?.voiceModelId ?? body?.voiceModelId;
    const [model] = voiceModelId ? await db().select().from(models).where(eq(models.id, voiceModelId)) : [];
    const tags = voiceTakesTags(model);
    const persona = avatar ? { name: avatar.name, bio: avatar.bio, tone: avatar.tone, style: avatar.style } : undefined;
    const script = await optimizeScript(String(body?.script ?? "").slice(0, 10000), { tags, persona, maxChars: model?.capabilities.maxChars ?? 3000 });
    return NextResponse.json({ script, tags });
  } catch (e) {
    return errorResponse(e);
  }
}
