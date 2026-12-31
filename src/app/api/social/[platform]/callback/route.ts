import { getCurrentUser } from "@/lib/auth";
import { InputError } from "@/lib/generations";
import { getSession } from "@/lib/session";
import { connect } from "@/lib/social/accounts";
import { backToKeys } from "@/lib/social/back";
import { MetaError, NoAnswer } from "@/lib/social/meta";
import { isAccountPlatform, SOCIAL } from "@/lib/social/shared";

const STATE_TTL_MS = 15 * 60_000;

// Instagram, Facebook, LinkedIn, Google or TikTok sends the person back here with a one-time code.
export async function GET(req: Request, ctx: RouteContext<"/api/social/[platform]/callback">) {
  const { platform } = await ctx.params;
  if (!isAccountPlatform(platform)) return new Response("Not found", { status: 404 });
  const user = await getCurrentUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  const q = new URL(req.url).searchParams;
  const { label } = SOCIAL[platform];

  // The state is used once, whatever happens next.
  const session = await getSession();
  const started = session.social;
  session.social = undefined;
  await session.save();
  if (!started || started.platform !== platform || started.state !== q.get("state") || Date.now() - started.at > STATE_TTL_MS) {
    return backToKeys({ error: `That ${label} sign-in wasn't started here or took too long. Press Connect again.` });
  }
  // TikTok's docs name it both ways.
  const code = q.get("code") ?? q.get("auth_code");
  if (!code) return backToKeys({ error: `${label} wasn't connected: ${["access_denied", "user_cancelled_login", "user_cancelled_authorize"].includes(q.get("error") ?? "") ? "you cancelled" : (q.get("error_description") ?? "no code came back").slice(0, 200)}.` });

  try {
    const names = await connect(user, platform, code);
    return backToKeys({ connected: names.join(", ") });
  } catch (e) {
    if (e instanceof InputError) return backToKeys({ error: e.message });
    if (e instanceof MetaError) return backToKeys({ error: `${label} said: ${e.message}` });
    console.error(`[social] connecting ${platform} failed: ${e instanceof Error ? e.message : String(e)}`);
    return backToKeys({ error: e instanceof NoAnswer ? `Couldn't reach ${label}. Try again.` : `Couldn't connect ${label}. Try again.` });
  }
}
