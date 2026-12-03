import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { and, count, eq, gt, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { getSession } from "@/lib/session";

const { users, loginTokens } = schema;
const TOKEN_TTL_MS = 15 * 60 * 1000;
const MAX_LIVE_TOKENS = 5;

export async function getCurrentUser(): Promise<User | null> {
  const session = await getSession();
  if (!session.userId) return null;
  const [user] = await db().select().from(users).where(eq(users.id, session.userId));
  return user ?? null;
}

/** For pages: redirects to /login when signed out. */
export async function requireUser(): Promise<User> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

/** Returns a one-time token, or null if this user already has too many live links. */
export async function createLoginToken(userId: string): Promise<string | null> {
  const now = new Date();
  const [{ live }] = await db()
    .select({ live: count() })
    .from(loginTokens)
    .where(and(eq(loginTokens.userId, userId), isNull(loginTokens.usedAt), gt(loginTokens.expiresAt, now)));
  if (live >= MAX_LIVE_TOKENS) return null;

  const token = randomBytes(32).toString("base64url");
  await db()
    .insert(loginTokens)
    .values({ tokenHash: hashToken(token), userId, expiresAt: new Date(now.getTime() + TOKEN_TTL_MS) });
  return token;
}

/** Marks the token used (once) and returns its user, or null if invalid, expired or already used. */
export async function consumeLoginToken(token: string): Promise<User | null> {
  const now = new Date();
  const [row] = await db()
    .update(loginTokens)
    .set({ usedAt: now })
    .where(and(eq(loginTokens.tokenHash, hashToken(token)), isNull(loginTokens.usedAt), gt(loginTokens.expiresAt, now)))
    .returning({ userId: loginTokens.userId });
  if (!row) return null;
  const [user] = await db().update(users).set({ lastLoginAt: now }).where(eq(users.id, row.userId)).returning();
  return user ?? null;
}
