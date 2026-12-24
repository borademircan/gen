import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getSession } from "@/lib/session";
import { appFor, redirectUri } from "@/lib/social/accounts";
import { linkedinLogin } from "@/lib/social/linkedin";
import { loginUrl } from "@/lib/social/meta";
import { isSocialPlatform, SOCIAL } from "@/lib/social/shared";
import { backToKeys } from "@/lib/social/back";

// Sends the person to Instagram, Facebook or LinkedIn to allow posting. They come back to ../callback.
export async function GET(_req: Request, ctx: RouteContext<"/api/social/[platform]/connect">) {
  const { platform } = await ctx.params;
  if (!isSocialPlatform(platform)) return new Response("Not found", { status: 404 });
  if (!(await getCurrentUser())) return new Response("Not signed in", { status: 401 });
  const app = await appFor(platform);
  if (!app) return backToKeys({ error: `Save your ${SOCIAL[platform].label} app on this page first` });
  const state = randomBytes(24).toString("base64url");
  const session = await getSession();
  session.social = { state, platform, at: Date.now() };
  await session.save();
  return NextResponse.redirect(platform === "linkedin" ? linkedinLogin(app, redirectUri(platform), state) : loginUrl(platform, app, redirectUri(platform), state));
}
