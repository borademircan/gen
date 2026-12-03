import { NextResponse } from "next/server";
import { consumeLoginToken } from "@/lib/auth";
import { env } from "@/lib/env";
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
  // Only same-site relative paths, so the link can't be used to redirect elsewhere.
  const next = String(form.get("next") ?? "");
  const safeNext = /^\/(?!\/)[\w\-/]*$/.test(next) ? next : "/";
  return NextResponse.redirect(new URL(safeNext, base), 303);
}
