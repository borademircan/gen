"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createLoginToken, requireUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { sendMagicLink } from "@/lib/mail";
import { testClaude } from "@/lib/claude-cli";
import { checkKey } from "@/lib/key-checks";
import { removeSecret, SECRET_DEFS, SECRET_NAMES, SecretsError, setSecret, type SecretName } from "@/lib/secrets";
import { forgetCheck, recordCheck } from "@/lib/setup";
import { getSession, RECENT_SIGN_IN_MS } from "@/lib/session";
import { InputError } from "@/lib/generations";
import { disconnect } from "@/lib/social/accounts";
import { checkOf, tabOf, tabOfKey, type SettingsTab } from "./settings";

/** Back to the tab the person was on. `key` opens that key's row. */
const back = (tab: SettingsTab, params: Record<string, string>) => `/keys?${new URLSearchParams({ tab, ...params })}`;

/** Every key change re-checks, on the server: signed in, and signed in within the last 15 minutes. */
async function requireRecentSignIn(name: SecretName) {
  const user = await requireUser();
  const s = await getSession();
  if (!s.signedInAt || Date.now() - s.signedInAt > RECENT_SIGN_IN_MS) {
    redirect(back(tabOfKey(name), { error: "For security, sign in again (button below) before changing keys.", key: name }));
  }
  return user;
}

function keyName(formData: FormData): SecretName {
  const name = String(formData.get("name") ?? "");
  if (!SECRET_NAMES.includes(name as SecretName)) redirect(back("keys", { error: "Unknown key" }));
  return name as SecretName;
}

export async function saveKeyAction(formData: FormData) {
  const name = keyName(formData);
  const user = await requireRecentSignIn(name);
  const tab = tabOfKey(name);
  const value = String(formData.get("value") ?? "").trim();
  // Tested before it's saved: a key the provider refuses isn't stored (see src/lib/key-checks.ts).
  const result = !value ? null : name === "CLAUDE_CODE_OAUTH_TOKEN" ? await testClaude(value) : await checkKey(name, value);
  if (result?.ok === false) redirect(back(tab, { error: `${SECRET_DEFS[name].label}: ${result.message} It wasn't saved.`, key: name }));
  let error: string | null = null;
  try {
    await setSecret(user, name, value);
  } catch (e) {
    if (!(e instanceof SecretsError)) throw e;
    error = e.message;
  }
  if (!error && result) await recordCheck(checkOf(name), result);
  revalidatePath("/", "layout"); // model lists depend on which keys are set
  redirect(back(tab, error ? { error, key: name } : { saved: name }));
}

export async function removeKeyAction(formData: FormData) {
  const name = keyName(formData);
  const user = await requireRecentSignIn(name);
  await removeSecret(user, name);
  await forgetCheck(checkOf(name));
  revalidatePath("/", "layout");
  redirect(back(tabOfKey(name), { removed: name }));
}

/** Forgets a connected Instagram account or Facebook Page, and cancels the posts waiting on it. */
export async function disconnectAccountAction(formData: FormData) {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");
  try {
    if (/^[0-9a-f-]{36}$/i.test(id)) await disconnect(user, id);
  } catch (e) {
    if (!(e instanceof InputError)) throw e; // already gone
  }
  revalidatePath("/keys");
}

/** Emails you a fresh sign-in link that comes back to the same tab. */
export async function sendKeysSignInLinkAction(formData: FormData) {
  const tab = tabOf(formData.get("tab"));
  const user = await requireUser();
  const token = await createLoginToken(user.id);
  if (!token) redirect(back(tab, { error: "Too many sign-in links are still open. Use one, or wait 15 minutes." }));
  const link = `${env().APP_URL.replace(/\/$/, "")}/auth/verify?token=${encodeURIComponent(token)}&next=${encodeURIComponent(back(tab, {}))}`;
  let error: string | null = null;
  try {
    await sendMagicLink(user.email, link);
  } catch (e) {
    console.error("[keys] sending sign-in link failed", e);
    error = "Couldn't send the email. Try again in a minute.";
  }
  redirect(back(tab, error ? { error } : { sent: "1" }));
}
