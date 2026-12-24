import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { env } from "@/lib/env";
import { InputError } from "@/lib/generations";
import { refreshSecrets, seal, secret, unseal } from "@/lib/secrets";
import { connectLinkedIn } from "./linkedin";
import { accessToken, connectYouTube } from "./youtube";
import { connectFacebook, connectInstagram, MetaError, renewInstagram, type App, type Auth, type Connected } from "./meta";
import { CANCELLABLE, SOCIAL, type AccountPlatform, type AccountView } from "./shared";

// The Instagram accounts, Facebook Pages and LinkedIn profiles and YouTube channels each person connected (used by the app and the worker).

const { socialAccounts, socialPosts } = schema;
export type SocialAccount = typeof socialAccounts.$inferSelect;

/** The Meta app saved on the Keys page as id:secret, or id:secret:configuration for an app with Facebook Login for Business. */
export async function appFor(platform: AccountPlatform): Promise<App | null> {
  await refreshSecrets();
  const v = secret(({ instagram: "INSTAGRAM_APP", facebook: "FACEBOOK_APP", linkedin: "LINKEDIN_APP", youtube: "YOUTUBE_APP" } as const)[platform]);
  const [id, appSecret, configId] = v?.split(":") ?? [];
  return id && appSecret ? { id, secret: appSecret, configId } : null;
}

export const redirectUri = (platform: AccountPlatform) => `${env().APP_URL.replace(/\/$/, "")}/api/social/${platform}/callback`;

/** Binds a token to its owner and account, so it can't be moved to another row. */
const sealName = (a: { userId: string; platform: string; remoteId: string }) => `social:${a.userId}:${a.platform}:${a.remoteId}`;

export async function authOf(a: SocialAccount): Promise<Auth> {
  const app = await appFor(a.platform);
  if (a.platform === "youtube") {
    if (!app) throw new InputError("Save your YouTube app on the Keys page first");
    try {
      return { token: await accessToken(app, unseal(sealName(a), a.tokenCipher)) };
    } catch (e) {
      if (e instanceof MetaError && e.badToken) await db().update(socialAccounts).set({ needsReconnect: true }).where(eq(socialAccounts.id, a.id));
      throw e;
    }
  }
  // Only graph.facebook.com is signed: not LinkedIn, nor Instagram's own login (no configuration).
  const signed = a.platform === "facebook" || (a.platform === "instagram" && app?.configId);
  return { token: unseal(sealName(a), a.tokenCipher), appSecret: signed ? app?.secret : undefined };
}

const CONNECT = { instagram: connectInstagram, facebook: connectFacebook, linkedin: connectLinkedIn, youtube: connectYouTube };

/** Finishes a sign-in at the platform. Returns the names of what was connected. */
export async function connect(user: User, platform: AccountPlatform, code: string): Promise<string[]> {
  const app = await appFor(platform);
  if (!app) throw new InputError(`Save your ${SOCIAL[platform].label} app on this page first`);
  const found: Connected[] = await CONNECT[platform](app, redirectUri(platform), code);
  if (!found.length && platform === "youtube") throw new InputError("This Google account has no YouTube channel. Make one on youtube.com, or connect again and pick another account.");
  if (!found.length) throw new InputError(platform === "facebook" ? "Facebook gave no Page you can post to. Connect again and pick your Page in Facebook's window." : "Meta gave no Instagram account. Connect again and pick your account in Meta's window; it has to be a business or creator account.");
  for (const c of found) {
    const row = { name: c.name, tokenCipher: seal(sealName({ userId: user.id, platform, remoteId: c.remoteId }), c.token), tokenAt: new Date(), tokenExpiresAt: c.expiresAt, needsReconnect: false, statsError: null, statsNextAt: new Date() };
    await db()
      .insert(socialAccounts)
      .values({ userId: user.id, platform, remoteId: c.remoteId, ...row })
      .onConflictDoUpdate({ target: [socialAccounts.userId, socialAccounts.platform, socialAccounts.remoteId], set: row });
  }
  return found.map((c) => c.name);
}

export async function listAccounts(user: User): Promise<AccountView[]> {
  const rows = await db().select().from(socialAccounts).where(eq(socialAccounts.userId, user.id)).orderBy(socialAccounts.platform, socialAccounts.createdAt);
  return rows.map((a) => ({ id: a.id, platform: a.platform, name: a.name, needsReconnect: a.needsReconnect || (a.tokenExpiresAt !== null && a.tokenExpiresAt < new Date()), endsAt: a.platform === "linkedin" || a.platform === "youtube" ? (a.tokenExpiresAt?.toISOString() ?? null) : null }));
}

/** Forgets an account and its token. Posts still waiting on it are cancelled with it. */
export async function disconnect(user: User, id: string): Promise<void> {
  await db().transaction(async (tx) => {
    const [a] = await tx.select({ id: socialAccounts.id }).from(socialAccounts).where(and(eq(socialAccounts.id, id), eq(socialAccounts.userId, user.id)));
    if (!a) throw new InputError("Account not found");
    await tx.delete(socialPosts).where(and(eq(socialPosts.accountId, a.id), inArray(socialPosts.status, CANCELLABLE)));
    await tx.delete(socialAccounts).where(eq(socialAccounts.id, a.id));
  });
}

/** Worker, hourly: tokens of Instagram's own login last 60 days, so ones in their last 30 are renewed. Unified login has no renewal. */
export async function renewTokens(): Promise<void> {
  if ((await appFor("instagram"))?.configId) return;
  const due = await db()
    .select()
    .from(socialAccounts)
    .where(and(eq(socialAccounts.platform, "instagram"), eq(socialAccounts.needsReconnect, false), lt(socialAccounts.tokenExpiresAt, sql`now() + interval '30 days'`), lt(socialAccounts.tokenAt, sql`now() - interval '25 hours'`)));
  for (const a of due) {
    try {
      const next = await renewInstagram((await authOf(a)).token);
      await db()
        .update(socialAccounts)
        .set({ tokenCipher: seal(sealName(a), next.token), tokenAt: new Date(), tokenExpiresAt: next.expiresAt })
        .where(eq(socialAccounts.id, a.id));
    } catch (e) {
      if (e instanceof MetaError && e.badToken) await db().update(socialAccounts).set({ needsReconnect: true }).where(eq(socialAccounts.id, a.id));
      console.error(`[social] renewing the token of account ${a.id} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
