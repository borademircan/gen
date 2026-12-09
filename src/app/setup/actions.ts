"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { createLoginToken, requireUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { testClaude } from "@/lib/claude-cli";
import { checkKey } from "@/lib/key-checks";
import { sendMagicLink, sendTestEmail } from "@/lib/mail";
import { refreshSecrets, secret, SECRET_DEFS, SECRET_NAMES, SecretsError, setSecret, type SecretName } from "@/lib/secrets";
import { getSession } from "@/lib/session";
import { buildSmtpUrl, joinFrom } from "@/lib/smtp-fields";
import {
  canChangeSettings,
  checkSetupCode,
  clearSetupCode,
  completeSetup,
  hasAccount,
  mailFrom,
  recordCheck,
  setMailFrom,
  setSetupStep,
  setupCodeProven,
  SETUP_STEPS,
  type SetupStep,
} from "@/lib/setup";

const to = (step: SetupStep, params: Record<string, string> = {}) => `/setup?${new URLSearchParams({ step, ...params })}`;

function stepOf(formData: FormData): SetupStep {
  const s = String(formData.get("step") ?? "");
  return (SETUP_STEPS as readonly string[]).includes(s) ? (s as SetupStep) : "claude";
}

/** Signed in, and allowed to change keys (recent sign-in, or the unfinished setup's own session). */
async function guard(step: SetupStep) {
  const user = await requireUser();
  if (!(await canChangeSettings())) {
    redirect(to(step, { error: "For security, sign in again before changing keys (the button below emails a link)." }));
  }
  return user;
}

/** A fresh sign-in link that comes back to the wizard (the Keys page is closed until setup is done). */
export async function sendSetupSignInLinkAction(formData: FormData) {
  const step = stepOf(formData);
  const user = await requireUser();
  const oneTime = await createLoginToken(user.id);
  if (!oneTime) redirect(to(step, { error: "Too many sign-in links are still open. Use one, or wait 15 minutes." }));
  const query = new URLSearchParams({ next: `/setup?step=${step}` });
  query.set("tok" + "en", oneTime);
  const link = `${env().APP_URL.replace(/\/$/, "")}/auth/verify?${query}`;
  let failed = false;
  try {
    await sendMagicLink(user.email, link);
  } catch (e) {
    console.error("[setup] sending sign-in link failed", e);
    failed = true;
  }
  redirect(to(step, failed ? { error: "Couldn't send the email. Try again in a minute." } : { sent: "1" }));
}

// ---------- Before the account exists ----------

const CODE_ERRORS = {
  wrong: "That isn't the setup code. Check the server log and try again.",
  expired: "That code has expired. Reload this page and a new one is printed to the log.",
  locked: "Too many wrong codes. Reload this page and a new one is printed to the log.",
};

export async function verifyCodeAction(formData: FormData) {
  if (await hasAccount()) redirect("/setup");
  const r = await checkSetupCode(String(formData.get("code") ?? ""));
  if (r !== "ok") redirect(`/setup?${new URLSearchParams({ error: CODE_ERRORS[r] })}`);
  const s = await getSession();
  s.setupCodeOkAt = Date.now();
  await s.save();
  redirect("/setup");
}

export async function createOwnerAction(formData: FormData) {
  if (!(await setupCodeProven())) redirect("/setup");
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const name = String(formData.get("name") ?? "").trim().slice(0, 80);
  if (!z.string().email().safeParse(email).success) redirect(`/setup?${new URLSearchParams({ error: "Enter a valid email address." })}`);

  // A lock, so two browsers finishing this step at once still make only one account.
  const user = await db().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(424242)`);
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(schema.users);
    if (n > 0) return null;
    const [row] = await tx.insert(schema.users).values({ email, name: name || null, lastLoginAt: new Date() }).returning();
    return row;
  });
  if (!user) redirect("/login");

  // Signed in straight away: the setup code proved this browser belongs to the server's owner.
  const s = await getSession();
  s.userId = user.id;
  s.signedInAt = Date.now();
  s.setupOwner = true;
  s.setupCodeOkAt = undefined;
  await s.save();
  await clearSetupCode();
  await setSetupStep("claude");
  redirect(to("claude"));
}

// ---------- Claude ----------

export async function testClaudeAction() {
  await requireUser();
  const r = await testClaude();
  await recordCheck("CLAUDE", r);
  redirect(to("claude"));
}

export async function saveClaudeTokenAction(formData: FormData) {
  const user = await guard("claude");
  const pasted = String(formData.get("value") ?? "").trim();
  if (!pasted) redirect(to("claude", { error: "Paste what `claude setup-token` printed." }));
  const r = await testClaude(pasted);
  if (!r.ok) redirect(to("claude", { error: `Claude didn't work with it, so it wasn't saved: ${r.message}` }));
  let error: string | null = null;
  try {
    await setSecret(user, "CLAUDE_CODE_OAUTH_TOKEN", pasted);
  } catch (e) {
    if (!(e instanceof SecretsError)) throw e;
    error = e.message;
  }
  if (error) redirect(to("claude", { error }));
  await recordCheck("CLAUDE", r);
  revalidatePath("/", "layout");
  redirect(to("claude", { saved: "CLAUDE_CODE_OAUTH_TOKEN" }));
}

// ---------- Provider keys ----------

export async function saveSetupKeyAction(formData: FormData) {
  const step = stepOf(formData);
  const user = await guard(step);
  const name = String(formData.get("name") ?? "") as SecretName;
  if (!SECRET_NAMES.includes(name) || name === "CLAUDE_CODE_OAUTH_TOKEN" || name === "SMTP_URL") redirect(to(step, { error: "Unknown key" }));
  const value = String(formData.get("value") ?? "").trim();
  if (!value) redirect(to(step, { error: "Paste the key first." }));

  const r = await checkKey(name, value);
  if (r.ok === false) redirect(to(step, { error: `${SECRET_DEFS[name].label}: ${r.message} It wasn't saved.` }));
  let error: string | null = null;
  try {
    await setSecret(user, name, value);
  } catch (e) {
    if (!(e instanceof SecretsError)) throw e;
    error = e.message;
  }
  if (error) redirect(to(step, { error }));
  await recordCheck(name, r);
  revalidatePath("/", "layout"); // model lists depend on which keys are set
  redirect(to(step, { saved: name }));
}

// ---------- Email ----------

export async function saveEmailAction(formData: FormData) {
  const user = await guard("email");
  await refreshSecrets();
  const field = (k: string) => String(formData.get(k) ?? "");
  const current = secret("SMTP_URL") || null;
  const parts = { host: field("host"), port: field("port"), user: field("user"), pass: field("pass") };
  let built = "";
  let fieldError: string | null = null;
  try {
    built = buildSmtpUrl(parts, current);
  } catch (e) {
    fieldError = e instanceof Error ? e.message : String(e);
  }
  if (fieldError) redirect(to("email", { error: fieldError }));
  // Saved only when it changed, so a mail server set in .env stays there.
  const typed = built !== current ? built : "";
  const smtp = built;
  const from = joinFrom(field("fromName"), field("fromEmail")) || (await mailFrom());
  if (from.length > 200 || !from.includes("@")) redirect(to("email", { error: "Enter a From address, e.g. Gen <gen@your-domain.com>." }));

  const r = await checkKey("SMTP_URL", smtp);
  if (r.ok === false) redirect(to("email", { error: `${r.message} Nothing was saved.` }));
  let sendError: string | null = null;
  try {
    await sendTestEmail(smtp, from, user.email);
  } catch (e) {
    sendError = e instanceof Error ? e.message : String(e);
  }
  if (sendError) redirect(to("email", { error: `The test email couldn't be sent: ${sendError}. Nothing was saved.` }));
  let error: string | null = null;
  if (typed) {
    try {
      await setSecret(user, "SMTP_URL", typed);
    } catch (e) {
      if (!(e instanceof SecretsError)) throw e;
      error = e.message;
    }
  }
  if (error) redirect(to("email", { error }));
  await setMailFrom(from);
  await recordCheck("SMTP_URL", { ok: true, message: `Test email sent to ${user.email} from ${from}.` });
  redirect(to("email", { saved: "SMTP_URL" }));
}

// ---------- Done ----------

export async function completeSetupAction() {
  await requireUser();
  await completeSetup();
  revalidatePath("/", "layout");
  redirect("/");
}
