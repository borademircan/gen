import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { setPrivate } from "@/lib/generations";

// POST { ids, private }: move items into your private library (true) or back to the shared one (false).
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    return NextResponse.json({ moved: await setPrivate(user, await req.json().catch(() => null)) });
  } catch (e) {
    return errorResponse(e);
  }
}
