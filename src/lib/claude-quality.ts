import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { isClaudeQuality, type ClaudeQuality } from "@/lib/claude-quality-shared";

// The saved Fast / Best setting (app_settings, one row). Read by every Claude call, in the app and
// in the worker (so no "server-only" here), and cached briefly instead of read each time.

let cached: { value: ClaudeQuality; at: number } | null = null;
const TTL_MS = 5_000;

export async function claudeQuality(): Promise<ClaudeQuality> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
  const value = await db()
    .select({ q: schema.appSettings.claudeQuality })
    .from(schema.appSettings)
    .where(eq(schema.appSettings.id, 1))
    .then(([r]) => (isClaudeQuality(r?.q) ? r.q : "fast"))
    .catch(() => "fast" as const);
  cached = { value, at: Date.now() };
  return value;
}

export async function setClaudeQuality(value: ClaudeQuality): Promise<void> {
  await db()
    .insert(schema.appSettings)
    .values({ id: 1, claudeQuality: value })
    .onConflictDoUpdate({ target: schema.appSettings.id, set: { claudeQuality: value, updatedAt: new Date() } });
  cached = { value, at: Date.now() };
}
