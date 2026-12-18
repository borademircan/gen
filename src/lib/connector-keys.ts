import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { connectorKeys, users, type User } from "@/db/schema";
import { InputError } from "@/lib/generations";

// Personal keys for Gen's Claude connector (/api/mcp). A key acts as the person who made it, so
// only its hash is kept; the key itself is shown once.

const hash = (key: string) => createHash("sha256").update(key).digest("hex");

export type ConnectorKeyView = { id: string; name: string; last4: string; createdAt: Date; lastUsedAt: Date | null };

export async function listConnectorKeys(user: User): Promise<ConnectorKeyView[]> {
  return db()
    .select({ id: connectorKeys.id, name: connectorKeys.name, last4: connectorKeys.last4, createdAt: connectorKeys.createdAt, lastUsedAt: connectorKeys.lastUsedAt })
    .from(connectorKeys)
    .where(and(eq(connectorKeys.userId, user.id), isNull(connectorKeys.revokedAt)))
    .orderBy(desc(connectorKeys.createdAt));
}

/** Makes a key and returns it: the only time it can be seen. */
export async function createConnectorKey(user: User, name: string, opts: { replace?: boolean } = {}): Promise<string> {
  const label = name.trim().slice(0, 60) || "Claude";
  // An app signing in again (OAuth) replaces the key it had, so reconnecting doesn't pile them up.
  if (opts.replace) {
    await db()
      .update(connectorKeys)
      .set({ revokedAt: new Date() })
      .where(and(eq(connectorKeys.userId, user.id), eq(connectorKeys.name, label), isNull(connectorKeys.revokedAt)));
  }
  if ((await listConnectorKeys(user)).length >= 10) throw new InputError("You have 10 keys already. Remove one first.");
  const key = `gen_${randomBytes(30).toString("base64url")}`;
  await db().insert(connectorKeys).values({ userId: user.id, name: label, keyHash: hash(key), last4: key.slice(-4) });
  return key;
}

export async function revokeConnectorKey(user: User, id: string): Promise<void> {
  await db()
    .update(connectorKeys)
    .set({ revokedAt: new Date() })
    .where(and(eq(connectorKeys.id, id), eq(connectorKeys.userId, user.id)));
}

/** The person a connector request acts for, from its `Authorization: Bearer gen_…` header. */
export async function userForConnectorKey(authorization: string | null): Promise<User | null> {
  const key = /^Bearer\s+(gen_[A-Za-z0-9_-]{20,})\s*$/.exec(authorization ?? "")?.[1];
  if (!key) return null;
  const [row] = await db()
    .select({ user: users, keyId: connectorKeys.id, lastUsedAt: connectorKeys.lastUsedAt })
    .from(connectorKeys)
    .innerJoin(users, eq(users.id, connectorKeys.userId))
    .where(and(eq(connectorKeys.keyHash, hash(key)), isNull(connectorKeys.revokedAt)));
  if (!row) return null;
  // Noted at most once a minute.
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
    await db().update(connectorKeys).set({ lastUsedAt: new Date() }).where(eq(connectorKeys.id, row.keyId));
  }
  return row.user;
}
