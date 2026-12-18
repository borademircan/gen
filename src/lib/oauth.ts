import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/db";
import { oauthClients, oauthCodes, users, type User } from "@/db/schema";
import { createConnectorKey } from "@/lib/connector-keys";
import { env } from "@/lib/env";

// OAuth 2.1 for the connector (/api/mcp), as ChatGPT and Claude expect it: apps register themselves,
// the person approves on Gen's /oauth/authorize page while signed in, and the app swaps the one-time
// code (with PKCE) for a token. Tokens are connector keys, listed and removable in Settings.

export const origin = () => env().APP_URL.replace(/\/$/, "");
const sha256 = (s: string) => createHash("sha256").update(s).digest();
const CODE_TTL_MS = 10 * 60 * 1000;

export class OAuthError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export function authServerMetadata() {
  const o = origin();
  return {
    issuer: o,
    authorization_endpoint: `${o}/oauth/authorize`,
    token_endpoint: `${o}/api/oauth/token`,
    registration_endpoint: `${o}/api/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["gen"],
  };
}

export function resourceMetadata() {
  const o = origin();
  return { resource: `${o}/api/mcp`, authorization_servers: [o], scopes_supported: ["gen"], bearer_methods_supported: ["header"], resource_name: "Gen" };
}

/** https only, or http on this machine (for trying it locally). */
function okRedirect(uri: unknown): uri is string {
  if (typeof uri !== "string" || uri.length > 2048) return false;
  try {
    const u = new URL(uri);
    return !u.hash && (u.protocol === "https:" || (u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname)));
  } catch {
    return false;
  }
}

export async function registerClient(body: Record<string, unknown>) {
  const uris = body.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every(okRedirect)) {
    throw new OAuthError("invalid_redirect_uri", "redirect_uris must be 1 to 10 https URLs");
  }
  const name = (typeof body.client_name === "string" && body.client_name.trim().slice(0, 60)) || "Connected app";
  const [c] = await db().insert(oauthClients).values({ name, redirectUris: uris }).returning();
  return {
    client_id: c.id,
    client_id_issued_at: Math.floor(c.createdAt.getTime() / 1000),
    client_name: c.name,
    redirect_uris: c.redirectUris,
    grant_types: ["authorization_code"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}

export async function getClient(id: unknown) {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [c] = await db().select().from(oauthClients).where(eq(oauthClients.id, id));
  return c ?? null;
}

export type AuthorizeRequest = { client: typeof oauthClients.$inferSelect; redirectUri: string; state?: string; codeChallenge: string };

/**
 * Checks an authorization request. Problems with the app or its redirect address are shown on the
 * page (never redirected to an address we can't trust); the rest go back to the app.
 */
export async function checkAuthorize(q: Record<string, string | string[] | undefined>): Promise<AuthorizeRequest | { error: string } | { redirect: string }> {
  const one = (k: string) => (typeof q[k] === "string" ? (q[k] as string) : undefined);
  const client = await getClient(one("client_id"));
  if (!client) return { error: "This app isn't registered with Gen. Try connecting again from the app." };
  const redirectUri = one("redirect_uri") ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
  if (!redirectUri || !client.redirectUris.includes(redirectUri)) return { error: "The app asked to return to an address it didn't register." };
  const state = one("state");
  const back = (error: string, description: string) => {
    const u = new URL(redirectUri);
    u.searchParams.set("error", error);
    u.searchParams.set("error_description", description);
    if (state) u.searchParams.set("state", state);
    return { redirect: u.toString() };
  };
  if (one("response_type") !== "code") return back("unsupported_response_type", "Only response_type=code is supported");
  const codeChallenge = one("code_challenge");
  if (!codeChallenge || one("code_challenge_method") !== "S256") return back("invalid_request", "PKCE with S256 is required");
  return { client, redirectUri, state, codeChallenge };
}

/** The person pressed Allow: a one-time code for the app, sent back to its redirect address. */
export async function approve(user: User, req: AuthorizeRequest): Promise<string> {
  const code = randomBytes(32).toString("base64url");
  await db()
    .insert(oauthCodes)
    .values({
      codeHash: sha256(code).toString("hex"),
      clientId: req.client.id,
      userId: user.id,
      redirectUri: req.redirectUri,
      codeChallenge: req.codeChallenge,
      expiresAt: new Date(Date.now() + CODE_TTL_MS),
    });
  const u = new URL(req.redirectUri);
  u.searchParams.set("code", code);
  if (req.state) u.searchParams.set("state", req.state);
  u.searchParams.set("iss", origin());
  return u.toString();
}

export function deny(req: AuthorizeRequest): string {
  const u = new URL(req.redirectUri);
  u.searchParams.set("error", "access_denied");
  if (req.state) u.searchParams.set("state", req.state);
  return u.toString();
}

/** authorization_code → access token (a connector key). Each code works once. */
export async function exchangeCode(form: URLSearchParams) {
  if (form.get("grant_type") !== "authorization_code") throw new OAuthError("unsupported_grant_type", "Only authorization_code is supported");
  const code = form.get("code") ?? "";
  const verifier = form.get("code_verifier") ?? "";
  if (!code || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) throw new OAuthError("invalid_request", "code and code_verifier are required");
  const [row] = await db()
    .update(oauthCodes)
    .set({ usedAt: new Date() })
    .where(and(eq(oauthCodes.codeHash, sha256(code).toString("hex")), isNull(oauthCodes.usedAt), gt(oauthCodes.expiresAt, new Date())))
    .returning();
  if (!row) throw new OAuthError("invalid_grant", "The code is unknown, used or expired");
  const clientId = form.get("client_id");
  if ((clientId && clientId !== row.clientId) || (form.get("redirect_uri") && form.get("redirect_uri") !== row.redirectUri)) {
    throw new OAuthError("invalid_grant", "The code was issued to another app or address");
  }
  if (sha256(verifier).toString("base64url") !== row.codeChallenge) throw new OAuthError("invalid_grant", "code_verifier doesn't match");
  const client = await getClient(row.clientId);
  const [user] = await db().select().from(users).where(eq(users.id, row.userId));
  if (!client || !user) throw new OAuthError("invalid_grant", "The code is no longer valid");
  const token = await createConnectorKey(user, `${client.name} (signed in)`, { replace: true });
  return { access_token: token, token_type: "Bearer", scope: "gen" };
}
