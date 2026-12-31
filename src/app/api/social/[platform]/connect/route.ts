import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getSession } from "@/lib/session";
import { appFor, redirectUri } from "@/lib/social/accounts";
import { linkedinLogin } from "@/lib/social/linkedin";
import { loginUrl } from "@/lib/social/meta";
import { isAccountPlatform, SOCIAL } from "@/lib/social/shared";
import { tiktokLogin } from "@/lib/social/tiktok";
import { youtubeLogin } from "@/lib/social/youtube";
import { backToKeys } from "@/lib/social/back";

// Sends the person to Instagram, Facebook, LinkedIn, Google or TikTok to allow posting. They come back to ../callback.
export async function GET(_req: Request, ctx: RouteContext<"/api/social/[platform]/connect">) {
  const { platform } = await ctx.params;
  if (!isAccountPlatform(platform)) return new Response("Not found", { status: 404 });
  if (!(await getCurrentUser())) return new Response("Not signed in", { status: 401 });
  const app = await appFor(platform);
  if (!app) return backToKeys({ error: `Save your ${SOCIAL[platform].label} app on this page first` });
  const state = randomBytes(24).toString("base64url");
  const session = await getSession();
  session.social = { state, platform, at: Date.now() };
  await session.save();
  const back = redirectUri(platform);
  return NextResponse.redirect(platform === "linkedin" ? linkedinLogin(app, back, state) : platform === "youtube" ? youtubeLogin(app, back, state) : platform === "tiktok" ? tiktokLogin(app, back, state) : loginUrl(platform, app, back, state));
}
