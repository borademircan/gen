"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { createConnectorKey, revokeConnectorKey } from "@/lib/connector-keys";
import { InputError } from "@/lib/generations";
import { getSession, RECENT_SIGN_IN_MS } from "@/lib/session";

export type NewKeyState = { key?: string; error?: string };

/** Like the API keys, a connector key needs a sign-in from the last 15 minutes: it can spend for you once approved. */
async function recentUser() {
  const user = await requireUser();
  const s = await getSession();
  return s.signedInAt && Date.now() - s.signedInAt <= RECENT_SIGN_IN_MS ? user : null;
}

export async function createConnectorKeyAction(_prev: NewKeyState, formData: FormData): Promise<NewKeyState> {
  const user = await recentUser();
  if (!user) return { error: "For security, sign in again (button above) before making a key." };
  try {
    const key = await createConnectorKey(user, String(formData.get("name") ?? ""));
    revalidatePath("/keys");
    return { key };
  } catch (e) {
    return { error: e instanceof InputError ? e.message : "Couldn't make the key" };
  }
}

export async function revokeConnectorKeyAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  await revokeConnectorKey(user, String(formData.get("id") ?? ""));
  revalidatePath("/keys");
}
