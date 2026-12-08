import "server-only";
import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { and, count, eq, gte, isNull, lt, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { env } from "@/lib/env";
import { getSession, RECENT_SIGN_IN_MS } from "@/lib/session";

// First-run setup (the /setup wizard).
// - Setup is pending until the wizard is finished. With no account yet, every page goes to /setup.
// - Until the account exists, /setup asks for a one-time code printed to the server log, so the
//   first stranger to open a public server can't claim it. Skipped when APP_URL is localhost.
// - Installs that already had an account were marked done by migration 0019.

export const SETUP_STEPS = ["code", "account", "claude", "images", "voice", "extras", "email", "done"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

export type AppSettings = typeof schema.appSettings.$inferSelect;
export type CheckResult = { ok: boolean | null; message: string };

const CODE_TTL_MS = 60 * 60 * 1000;
const MAX_CODE_ATTEMPTS = 5;
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L

export async function appSettings(): Promise<AppSettings> {
  const t = schema.appSettings;
  const [row] = await db().select().from(t).where(eq(t.id, 1));
  if (row) return row;
  await db().insert(t).values({ id: 1 }).onConflictDoNothing();
  const [created] = await db().select().from(t).where(eq(t.id, 1));
  return created;
}

export async function hasAccount(): Promise<boolean> {
  const [{ n }] = await db().select({ n: count() }).from(schema.users);
  return n > 0;
}

/** True until the wizard is finished (or the install was set up before the wizard existed). */
export async function setupPending(): Promise<boolean> {
  return !(await appSettings()).setupCompletedAt;
}

export function isLocalInstall(): boolean {
  const host = new URL(env().APP_URL).hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".localhost");
}

export function inDocker(): boolean {
  return existsSync("/.dockerenv");
}

function hashCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

const normalise = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * Makes a new setup code and prints it to the log when there's none, it expired, or it was guessed
 * wrong too often. Only while there's no account. Concurrent calls print at most one code.
 */
export async function ensureSetupCode(): Promise<void> {
  if ((await hasAccount()) || isLocalInstall()) return;
  await appSettings();
  const raw = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
  const t = schema.appSettings;
  const now = new Date();
  const updated = await db()
    .update(t)
    .set({ setupCodeHash: hashCode(raw), setupCodeExpiresAt: new Date(now.getTime() + CODE_TTL_MS), setupCodeAttempts: 0, updatedAt: now })
    .where(and(eq(t.id, 1), or(isNull(t.setupCodeHash), lt(t.setupCodeExpiresAt, now), gte(t.setupCodeAttempts, MAX_CODE_ATTEMPTS))))
    .returning({ id: t.id });
  if (updated.length) {
    const shown = `${raw.slice(0, 4)}-${raw.slice(4)}`;
    console.info(`[setup] Setup code: ${shown} (expires in 1 hour). Enter it at ${env().APP_URL.replace(/\/$/, "")}/setup`);
  }
}

/** Counts the attempt first, so guesses are limited even when sent in parallel. */
export async function checkSetupCode(input: string): Promise<"ok" | "wrong" | "expired" | "locked"> {
  const t = schema.appSettings;
  const [row] = await db()
    .update(t)
    .set({ setupCodeAttempts: sql`${t.setupCodeAttempts} + 1` })
    .where(eq(t.id, 1))
    .returning();
  if (!row?.setupCodeHash || !row.setupCodeExpiresAt) return "expired";
  if (row.setupCodeExpiresAt < new Date()) return "expired";
  if (row.setupCodeAttempts > MAX_CODE_ATTEMPTS) return "locked";
  const a = Buffer.from(hashCode(normalise(input)), "hex");
  const b = Buffer.from(row.setupCodeHash, "hex");
  return a.length === b.length && timingSafeEqual(a, b) ? "ok" : "wrong";
}

/** The code has done its job once the account exists. */
export async function clearSetupCode(): Promise<void> {
  const t = schema.appSettings;
  await db().update(t).set({ setupCodeHash: null, setupCodeExpiresAt: null, setupCodeAttempts: 0 }).where(eq(t.id, 1));
}

/** Code proven in this browser (needed before the account exists). */
export async function setupCodeProven(): Promise<boolean> {
  if (isLocalInstall()) return true;
  const s = await getSession();
  return Boolean(s.setupCodeOkAt && Date.now() - s.setupCodeOkAt < CODE_TTL_MS);
}

/**
 * Whether this session may change keys from the wizard: a sign-in in the last 15 minutes (as on the
 * Keys page), or the session that created the account during a setup that isn't finished yet.
 */
export async function canChangeSettings(): Promise<boolean> {
  const s = await getSession();
  if (!s.userId) return false;
  if (s.signedInAt && Date.now() - s.signedInAt <= RECENT_SIGN_IN_MS) return true;
  return Boolean(s.setupOwner) && (await setupPending());
}

export async function setSetupStep(step: SetupStep): Promise<void> {
  await appSettings();
  await db().update(schema.appSettings).set({ setupStep: step, updatedAt: new Date() }).where(eq(schema.appSettings.id, 1));
}

export async function completeSetup(): Promise<void> {
  await appSettings();
  const now = new Date();
  await db().update(schema.appSettings).set({ setupCompletedAt: now, setupStep: "done", updatedAt: now }).where(eq(schema.appSettings.id, 1));
}

/** Saves the last test result of a connection (Claude, a key, email) for the Keys page. */
export async function recordCheck(name: string, result: CheckResult): Promise<void> {
  await appSettings();
  const t = schema.appSettings;
  const entry = JSON.stringify({ [name]: { ...result, at: new Date().toISOString() } });
  await db().update(t).set({ checks: sql`${t.checks} || ${entry}::jsonb` }).where(eq(t.id, 1));
}

export async function forgetCheck(name: string): Promise<void> {
  const t = schema.appSettings;
  await db().update(t).set({ checks: sql`${t.checks} - ${name}::text` }).where(eq(t.id, 1));
}

/** Sender for sign-in emails: set in the wizard, else MAIL_FROM in .env. */
export async function mailFrom(): Promise<string> {
  return (await appSettings()).mailFrom || env().MAIL_FROM;
}

export async function setMailFrom(value: string | null): Promise<void> {
  await appSettings();
  await db().update(schema.appSettings).set({ mailFrom: value, updatedAt: new Date() }).where(eq(schema.appSettings.id, 1));
}

// ---------- What each key turns on, from the models in the database (seeded from src/db/seed.ts) ----------

const PROVIDER_OF: Partial<Record<string, (typeof schema.models.$inferSelect)["provider"]>> = {
  CLAUDE_CODE_OAUTH_TOKEN: "claude",
  FAL_KEY: "fal",
  BYTEPLUS_API_KEY: "byteplus",
  ELEVENLABS_API_KEY: "elevenlabs",
  SUNO_API_KEY: "suno",
  REPLICATE_API_TOKEN: "replicate",
};

const KIND_WORDS: Record<string, [string, string]> = {
  image: ["image model", "image models"],
  video: ["video model", "video models"],
  lipsync: ["talking-clip model", "talking-clip models"],
  tts: ["voice model", "voice models"],
  train: ["character trainer", "character trainers"],
  llm: ["text model", "text models"],
};

/** e.g. "9 image models, 8 video models: FLUX.1 [schnell], Kling 2.1, …" per key name. */
export async function unlocks(): Promise<Record<string, string>> {
  const rows = await db()
    .select({ provider: schema.models.provider, kind: schema.models.kind, name: schema.models.name })
    .from(schema.models)
    .where(eq(schema.models.enabled, true))
    .orderBy(schema.models.sortOrder);
  const out: Record<string, string> = {};
  for (const [key, provider] of Object.entries(PROVIDER_OF)) {
    const mine = rows.filter((r) => r.provider === provider);
    if (!mine.length) continue;
    const kinds = new Map<string, number>();
    for (const r of mine) kinds.set(r.kind, (kinds.get(r.kind) ?? 0) + 1);
    const counts = [...kinds].map(([k, n]) => `${n} ${KIND_WORDS[k]?.[n === 1 ? 0 : 1] ?? k}`).join(", ");
    const names = mine.slice(0, 4).map((r) => r.name).join(", ");
    out[key] = `${counts}: ${names}${mine.length > 4 ? ", …" : ""}`;
  }
  return out;
}
