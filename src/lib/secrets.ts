import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { env } from "@/lib/env";

// API keys managed on the Keys page.
// - Stored encrypted (AES-256-GCM) with KEYS_ENCRYPTION_KEY, which lives only in the server's .env.
// - The key name is bound in as authenticated data, so a ciphertext can't be moved to another name.
// - Plaintext is decrypted only in server memory, never returned to the browser or logged.
// - A key saved here takes precedence over the same variable in .env.

export const SECRET_DEFS = {
  CLAUDE_CODE_OAUTH_TOKEN: {
    label: "Claude sign-in token",
    help: "The assistant, Animation, Read image and Write text, on your own Claude plan. On your own computer run `claude setup-token` and paste what it prints. Not needed where Claude Code is already signed in on this machine.",
  },
  FAL_KEY: {
    label: "fal.ai API key",
    help: "Images, most video, characters. From fal.ai → Dashboard → API keys.",
  },
  BYTEPLUS_API_KEY: {
    label: "BytePlus ModelArk API key",
    help: "Seedance video. From the BytePlus ModelArk console → API keys.",
  },
  ELEVENLABS_API_KEY: {
    label: "ElevenLabs API key",
    help: "Voices straight from your ElevenLabs account, including voices you clone there. From elevenlabs.io → Developers → API keys.",
  },
  SUNO_API_KEY: {
    label: "Suno API key (sunoapi.org)",
    help: "Optional. Songs and instrumentals from Suno in Studio's music lane, through sunoapi.org (a third-party gateway, not Suno itself). From sunoapi.org → API key.",
  },
  REPLICATE_API_TOKEN: {
    label: "Replicate API token",
    help: "FLUX with a character's LoRA and no safety filter, and P-Video-Avatar talking clips. From replicate.com → Account settings → API tokens.",
  },
  CIVITAI_API_TOKEN: {
    label: "Civitai API key",
    help: "Optional. Lets the LoRA node download Civitai LoRAs that need a signed-in account. From civitai.com → Account settings → API keys.",
  },
  PEXELS_API_KEY: {
    label: "Pexels API key",
    help: "Optional. Stock photos and videos in Studio. Free from pexels.com/api (sign in, then Your API key).",
  },
  OPENVERSE_KEY: {
    label: "Openverse key",
    help: "Optional. More sound effect searches in Studio (a few a day work without it). Free: register at api.openverse.org, confirm the email, then paste client_id:client_secret (with the colon between them).",
  },
  INSTAGRAM_APP: {
    label: "Instagram app",
    help: "Optional. Posts episodes to your Instagram. From your own app on developers.facebook.com → Instagram → API setup with Unified login: paste the app ID, the app secret (App settings → Basic) and the configuration ID as id:secret:configuration. An older app with Instagram login takes its Instagram app ID and secret as id:secret. Then connect the account under Posting accounts.",
  },
  LINKEDIN_APP: {
    label: "LinkedIn app",
    help: "Optional. Posts episodes to your LinkedIn profile. From your own app on linkedin.com/developers → Auth: paste the Client ID and Client Secret as id:secret (with the colon between them). Then connect the profile under Posting accounts.",
  },
  YOUTUBE_APP: {
    label: "YouTube app",
    help: "Optional. Posts episodes to your YouTube channel and reads its numbers. From your own project on console.cloud.google.com → Google Auth Platform → Clients (type: Web application): paste the client ID and client secret as id:secret (with the colon between them). Then connect the channel under Posting accounts.",
  },
  TIKTOK_APP: {
    label: "TikTok app",
    help: "Optional. Posts episodes to your TikTok. From your own app on business-api.tiktok.com → My Apps → App Detail: paste the App ID and Secret as id:secret (with the colon between them). Then connect the account under Posting accounts.",
  },
  FACEBOOK_APP: {
    label: "Facebook app",
    help: "Optional. Posts episodes to your Facebook Page. From your own app on developers.facebook.com → App settings → Basic: paste the app ID and secret as id:secret, or id:secret:configuration if the app uses Facebook Login for Business. Then connect the Page under Posting accounts.",
  },
  SMTP_URL: {
    label: "Email (SMTP URL)",
    help: "Sends sign-in links. Format: smtps://<user>:<your password>@<smtp host>:465",
  },
} as const;

export type SecretName = keyof typeof SECRET_DEFS;
export const SECRET_NAMES = Object.keys(SECRET_DEFS) as SecretName[];

export class SecretsError extends Error {}

function masterKey(): Buffer | null {
  const k = env().KEYS_ENCRYPTION_KEY;
  return k ? Buffer.from(k, "base64") : null;
}

export function encryptionConfigured(): boolean {
  return masterKey() !== null;
}

function encrypt(name: string, plaintext: string): string {
  const key = masterKey();
  if (!key) throw new SecretsError("KEYS_ENCRYPTION_KEY is not set on the server");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(name));
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString("base64");
}

function decrypt(name: string, ciphertext: string): string {
  const key = masterKey();
  if (!key) throw new SecretsError("KEYS_ENCRYPTION_KEY is not set on the server");
  const buf = Buffer.from(ciphertext, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
  decipher.setAAD(Buffer.from(name));
  decipher.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString("utf8");
}

/** Encrypts something other than a Keys page key (a connected account's token), bound to `name`. */
export const seal = (name: string, plaintext: string) => encrypt(name, plaintext);
export const unseal = (name: string, ciphertext: string) => decrypt(name, ciphertext);

// ---------- In-memory cache (each process refreshes at most every 15 s) ----------

const TTL_MS = 15_000;
type Cache = { at: number; values: Map<SecretName, string>; unreadable: Set<SecretName> };
const g = globalThis as unknown as { __secrets?: Cache };

export async function refreshSecrets(force = false): Promise<void> {
  if (!force && g.__secrets && Date.now() - g.__secrets.at < TTL_MS) return;
  const rows = await db().select().from(schema.secrets);
  const values = new Map<SecretName, string>();
  const unreadable = new Set<SecretName>();
  for (const r of rows) {
    if (!SECRET_NAMES.includes(r.name as SecretName)) continue;
    try {
      values.set(r.name as SecretName, decrypt(r.name, r.ciphertext));
    } catch {
      // Wrong or missing master key. Fall back to .env and show it on the Keys page.
      unreadable.add(r.name as SecretName);
    }
  }
  g.__secrets = { at: Date.now(), values, unreadable };
}

/** The key's value: saved on the Keys page if present, otherwise from .env. Call refreshSecrets() first. */
export function secret(name: SecretName): string | undefined {
  return g.__secrets?.values.get(name) || process.env[name] || undefined;
}

// ---------- Changes (callers must check for a recent sign-in) ----------

export const YOUTUBE_APP = /^[\w-]+\.apps\.googleusercontent\.com:[^:]+$/;

function validate(name: SecretName, value: string): string {
  const v = value.trim();
  if (!v) throw new SecretsError("Enter a value");
  if (v.length > 1000) throw new SecretsError("That's too long to be an API key");
  if (/\s/.test(v)) throw new SecretsError("Keys can't contain spaces or line breaks");
  if ((name === "INSTAGRAM_APP" || name === "FACEBOOK_APP") && !/^\d+:\w+(:\d+)?$/.test(v)) {
    throw new SecretsError("Paste the app ID and the app secret with a colon between them: id:secret, or id:secret:configuration");
  }
  if (name === "LINKEDIN_APP" && !/^\w+:[^:]+$/.test(v)) throw new SecretsError("Paste the Client ID and the Client Secret with a colon between them: id:secret");
  if (name === "TIKTOK_APP" && !/^\w+:\w+$/.test(v)) throw new SecretsError("Paste the App ID and the Secret with a colon between them: id:secret");
  if (name === "YOUTUBE_APP" && !YOUTUBE_APP.test(v)) throw new SecretsError("Paste the client ID (it ends in .apps.googleusercontent.com) and the client secret with a colon between them: id:secret");
  if (name === "SMTP_URL") {
    let u: URL;
    try {
      u = new URL(v);
    } catch {
      throw new SecretsError("Enter a URL in the form smtps://<user>:<your password>@<smtp host>:465");
    }
    if (u.protocol !== "smtp:" && u.protocol !== "smtps:") throw new SecretsError("The URL must start with smtp:// or smtps://");
  }
  return v;
}

export async function setSecret(user: User, name: SecretName, value: string): Promise<void> {
  const v = validate(name, value);
  const row = { ciphertext: encrypt(name, v), last4: v.slice(-4), updatedBy: user.id, updatedAt: new Date() };
  await db().transaction(async (tx) => {
    await tx.insert(schema.secrets).values({ name, ...row }).onConflictDoUpdate({ target: schema.secrets.name, set: row });
    await tx.insert(schema.secretEvents).values({ name, action: "set", userId: user.id });
  });
  await refreshSecrets(true);
}

export async function removeSecret(user: User, name: SecretName): Promise<void> {
  await db().transaction(async (tx) => {
    await tx.delete(schema.secrets).where(eq(schema.secrets.name, name));
    await tx.insert(schema.secretEvents).values({ name, action: "remove", userId: user.id });
  });
  await refreshSecrets(true);
}

// ---------- What the Keys page may show (no values) ----------

export type SecretStatus = {
  name: SecretName;
  label: string;
  help: string;
  source: "saved" | "environment" | "missing";
  /** A saved key that can't be decrypted with the current master key. */
  unreadable: boolean;
  last4: string | null;
  updatedAt: Date | null;
  updatedByEmail: string | null;
};

export async function secretStatus(): Promise<SecretStatus[]> {
  await refreshSecrets(true);
  const rows = await db()
    .select({ s: schema.secrets, email: schema.users.email })
    .from(schema.secrets)
    .innerJoin(schema.users, eq(schema.users.id, schema.secrets.updatedBy));
  return SECRET_NAMES.map((name) => {
    const row = rows.find((r) => r.s.name === name);
    const unreadable = g.__secrets?.unreadable.has(name) ?? false;
    const source = row && !unreadable ? "saved" : process.env[name] ? "environment" : "missing";
    return {
      name,
      ...SECRET_DEFS[name],
      source,
      unreadable,
      last4: row ? row.s.last4 : null,
      updatedAt: row?.s.updatedAt ?? null,
      updatedByEmail: row?.email ?? null,
    };
  });
}

export async function recentSecretEvents(limit = 20) {
  return db()
    .select({
      name: schema.secretEvents.name,
      action: schema.secretEvents.action,
      at: schema.secretEvents.createdAt,
      email: schema.users.email,
    })
    .from(schema.secretEvents)
    .innerJoin(schema.users, eq(schema.users.id, schema.secretEvents.userId))
    .orderBy(desc(schema.secretEvents.createdAt))
    .limit(limit);
}
