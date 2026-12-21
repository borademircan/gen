import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { setPrivateItems } from "@/lib/private";

// POST { items: [{ kind, id }], private }: move any kind of item to your Private view (true) or back out of it (false).
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const moved = await setPrivateItems(user, await req.json().catch(() => null));
    if (!moved) return NextResponse.json({ error: "Only the person who made it can change that" }, { status: 403 });
    return NextResponse.json({ moved });
  } catch (e) {
    return errorResponse(e);
  }
}
