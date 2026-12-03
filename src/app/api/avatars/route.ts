import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { createAvatar } from "@/lib/avatars";

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const avatar = await createAvatar(user, await req.json().catch(() => null));
    return NextResponse.json({ avatar: { id: avatar.id } }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
