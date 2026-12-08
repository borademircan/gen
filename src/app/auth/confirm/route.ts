import { NextResponse } from "next/server";
import { consumeLoginToken } from "@/lib/auth";
import { env } from "@/lib/env";
import { safeNextPath } from "@/lib/next-path";
import { getSession } from "@/lib/session";

export async function POST(req: Request) {
  const form = await req.formData();
  const token = String(form.get("token") ?? "");
  const base = env().APP_URL;

  const user = token ? await consumeLoginToken(token) : null;
  if (!user) return NextResponse.redirect(new URL("/login?error=expired", base), 303);

  const session = await getSession();
  session.userId = user.id;
  session.signedInAt = Date.now();
  await session.save();
  // Back to where the sign-in started (e.g. a wizard step); only paths on this site.
  return NextResponse.redirect(new URL(safeNextPath(form.get("next")), base), 303);
}
