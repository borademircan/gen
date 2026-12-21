import "server-only";
import { createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, eq, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { env } from "@/lib/env";
import { InputError } from "@/lib/generations";

// Share links for 3D pages: /s/3d/<token> opens the page full-window for anyone with the link, or
// only after its password. Turning sharing off forgets the token, so old links stop working; a new
// password also locks out everyone who unlocked it with the old one (their cookie is tied to it).

const { threePages } = schema;
const hash = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await hash(password, salt, 32)).toString("hex")}`;
}

async function passwordMatches(password: string, stored: string): Promise<boolean> {
  const [salt, want] = stored.split(":");
  if (!salt || !want) return false;
  const got = await hash(password, Buffer.from(salt, "hex"), 32);
  const expected = Buffer.from(want, "hex");
  return got.length === expected.length && timingSafeEqual(got, expected);
}

const shareInput = z.object({
  mode: z.enum(["off", "public", "password"]),
  password: z.string().min(4, "Use at least 4 characters for the password").max(200).optional(),
});

/** Sets who can open a page's share link. A password is needed the first time it's set to "password". */
export async function setThreeShare(user: User, id: string, raw: unknown): Promise<{ mode: "off" | "public" | "password"; path: string | null }> {
  const parsed = shareInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const { mode, password } = parsed.data;
  if (!z.string().uuid().safeParse(id).success) throw new InputError("3D page not found");
  const [row] = await db().select().from(threePages).where(and(eq(threePages.id, id), eq(threePages.userId, user.id)));
  if (!row) throw new InputError("3D page not found");
  if (mode !== "off" && row.privateTo) throw new InputError("This page is private. Move it out of private to share it.");
  if (mode !== "off" && row.status !== "ready") throw new InputError("Only a finished page can be shared");
  if (mode === "password" && !password && !row.sharePassword) throw new InputError("Give the page a password");
  const token = mode === "off" ? null : (row.shareToken ?? randomBytes(16).toString("base64url"));
  const sharePassword = mode === "password" ? (password ? await hashPassword(password) : row.sharePassword) : null;
  await db().update(threePages).set({ shareMode: mode, shareToken: token, sharePassword }).where(eq(threePages.id, id));
  return { mode, path: token ? `/s/3d/${token}` : null };
}

/** The shared page behind a link, if the link is still shared and the page isn't private. */
export async function sharedThreePage(token: string) {
  if (!/^[\w-]{10,64}$/.test(token)) return null;
  const [row] = await db()
    .select()
    .from(threePages)
    .where(and(eq(threePages.shareToken, token), ne(threePages.shareMode, "off"), isNull(threePages.privateTo), eq(threePages.status, "ready")));
  return row ?? null;
}

export const SHARE_COOKIE = "gen_share";

/** What the unlock cookie holds for a password page: tied to the link and to the password it was opened with. */
export function unlockValue(token: string, sharePassword: string): string {
  return createHmac("sha256", env().SESSION_SECRET).update(`3d:${token}:${sharePassword}`).digest("base64url");
}

export function isUnlocked(token: string, sharePassword: string | null, cookie: string | undefined): boolean {
  if (!sharePassword || !cookie) return false;
  const want = Buffer.from(unlockValue(token, sharePassword));
  const got = Buffer.from(cookie);
  return got.length === want.length && timingSafeEqual(got, want);
}

// Wrong guesses per link, kept in memory: at most 10 in 15 minutes, so passwords can't be guessed quickly.
const TRIES = 10;
const WINDOW_MS = 15 * 60_000;
const g = globalThis as typeof globalThis & { __shareTries?: Map<string, number[]> };
const tries = (g.__shareTries ??= new Map<string, number[]>());

/** Checks a password for a link: "ok", "wrong", or "wait" after too many wrong ones. */
export async function tryPassword(token: string, password: string): Promise<"ok" | "wrong" | "wait"> {
  const now = Date.now();
  const recent = (tries.get(token) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= TRIES) return "wait";
  const row = await sharedThreePage(token);
  if (row?.shareMode === "password" && row.sharePassword && (await passwordMatches(password.slice(0, 200), row.sharePassword))) {
    tries.delete(token);
    return "ok";
  }
  tries.set(token, [...recent, now]);
  return "wrong";
}
