"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createLoginToken, requireUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { sendMagicLink } from "@/lib/mail";
import { removeSecret, SECRET_NAMES, SecretsError, setSecret, type SecretName } from "@/lib/secrets";
import { getSession, RECENT_SIGN_IN_MS } from "@/lib/session";

const back = (params: Record<string, string>) => `/keys?${new URLSearchParams(params)}`;

/** Every key change re-checks, on the server: signed in, and signed in within the last 15 minutes. */
async function requireRecentSignIn() {
  const user = await requireUser();
  const s = await getSession();
  if (!s.signedInAt || Date.now() - s.signedInAt > RECENT_SIGN_IN_MS) {
    redirect(back({ error: "For security, sign in again (link below) before changing keys." }));
  }
  return user;
}

function keyName(formData: FormData): SecretName {
  const name = String(formData.get("name") ?? "");
  if (!SECRET_NAMES.includes(name as SecretName)) redirect(back({ error: "Unknown key" }));
  return name as SecretName;
}

export async function saveKeyAction(formData: FormData) {
  const user = await requireRecentSignIn();
  const name = keyName(formData);
  let error: string | null = null;
  try {
    await setSecret(user, name, String(formData.get("value") ?? ""));
  } catch (e) {
    if (!(e instanceof SecretsError)) throw e;
    error = e.message;
  }
  revalidatePath("/", "layout"); // model lists depend on which keys are set
  redirect(error ? back({ error }) : back({ saved: name }));
}

export async function removeKeyAction(formData: FormData) {
  const user = await requireRecentSignIn();
  const name = keyName(formData);
  await removeSecret(user, name);
  revalidatePath("/", "layout");
  redirect(back({ removed: name }));
}

/** Emails you a fresh sign-in link that comes back to /keys. */
export async function sendKeysSignInLinkAction() {
  const user = await requireUser();
  const token = await createLoginToken(user.id);
  if (!token) redirect(back({ error: "Too many sign-in links are still open. Use one, or wait 15 minutes." }));
  const link = `${env().APP_URL.replace(/\/$/, "")}/auth/verify?token=${encodeURIComponent(token)}&next=/keys`;
  let error: string | null = null;
  try {
    await sendMagicLink(user.email, link);
  } catch (e) {
    console.error("[keys] sending sign-in link failed", e);
    error = "Couldn't send the email. Try again in a minute.";
  }
  redirect(error ? back({ error }) : back({ sent: "1" }));
}
