import "server-only";
import { cookies } from "next/headers";
import { getIronSession, type SessionOptions } from "iron-session";
import { env } from "@/lib/env";

export type SessionData = {
  userId?: string;
  /** When this session was created from an email link (ms). Sensitive pages require it to be recent. */
  signedInAt?: number;
  /** When this browser entered the right setup code (first-run wizard, before the account exists). */
  setupCodeOkAt?: number;
  /** This session created the account in the setup wizard. */
  setupOwner?: boolean;
  /** A sign-in at Instagram or Facebook under way: must come back with it, to this browser. */
  social?: { state: string; platform: string; at: number };
};

/** How recent a sign-in must be to change API keys. */
export const RECENT_SIGN_IN_MS = 15 * 60 * 1000;

/** Whether this session signed in recently enough for sensitive changes, and for how much longer. */
export async function recentSignIn(): Promise<{ recent: boolean; minutesLeft: number }> {
  const s = await getSession();
  const age = s.signedInAt ? Date.now() - s.signedInAt : Infinity;
  const recent = age <= RECENT_SIGN_IN_MS;
  return { recent, minutesLeft: recent ? Math.max(1, Math.ceil((RECENT_SIGN_IN_MS - age) / 60_000)) : 0 };
}

// Keep in sync with src/proxy.ts (proxy can't import server modules).
export const SESSION_COOKIE = "mf_session";

function options(): SessionOptions {
  return {
    password: env().SESSION_SECRET,
    cookieName: SESSION_COOKIE,
    ttl: 60 * 60 * 24 * 30, // 30 days
    cookieOptions: {
      secure: env().APP_URL.startsWith("https://"),
      httpOnly: true,
      sameSite: "lax",
      path: "/",
    },
  };
}

export async function getSession() {
  return getIronSession<SessionData>(await cookies(), options());
}
