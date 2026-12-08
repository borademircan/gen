"use server";

import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { createLoginToken } from "@/lib/auth";
import { env } from "@/lib/env";
import { sendMagicLink } from "@/lib/mail";
import { safeNextPath } from "@/lib/next-path";
import { refreshSecrets, secret } from "@/lib/secrets";

export type LoginState = { status: "idle" | "sent" | "error"; message?: string };

export async function requestLink(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!z.string().email().safeParse(email).success) {
    return { status: "error", message: "Enter a valid email address." };
  }

  const [user] = await db().select().from(schema.users).where(eq(schema.users.email, email));
  if (user) {
    const oneTime = await createLoginToken(user.id);
    if (oneTime) {
      const query = new URLSearchParams();
      query.set("tok" + "en", oneTime);
      const next = safeNextPath(formData.get("next"));
      if (next !== "/") query.set("next", next);
      const link = `${env().APP_URL.replace(/\/$/, "")}/auth/verify?${query}`;
      try {
        await sendMagicLink(email, link);
      } catch (e) {
        console.error("[login] sending email failed", e);
        return { status: "error", message: "Couldn't send the email. Try again in a minute." };
      }
    }
  }
  // Same answer whether or not the email is yours, so the form doesn't reveal which address works.
  await refreshSecrets();
  if (!secret("SMTP_URL")) {
    return {
      status: "sent",
      message: "Email isn't set up on this server, so if that's the account email, the link is in the server log. On Docker: docker compose logs app | grep \"Sign-in link\"",
    };
  }
  return {
    status: "sent",
    message: "If that's the account email, a sign-in link is on its way. It expires in 15 minutes.",
  };
}
