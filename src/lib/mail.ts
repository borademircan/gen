import nodemailer from "nodemailer";
import { env } from "@/lib/env";
import { refreshSecrets, secret } from "@/lib/secrets";

export async function sendMagicLink(to: string, link: string) {
  const e = env();
  await refreshSecrets();
  const smtpUrl = secret("SMTP_URL"); // Keys page first, then .env
  if (!smtpUrl) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("SMTP_URL is not set; cannot send sign-in emails in production");
    }
    // Dev only: print the link instead of emailing it.
    console.info(`[mail] SMTP_URL not set. Sign-in link for ${to}: ${link}`);
    return;
  }
  const transport = nodemailer.createTransport(smtpUrl);
  await transport.sendMail({
    from: e.MAIL_FROM,
    to,
    subject: "Your Gen sign-in link",
    text: `Sign in to Gen:\n\n${link}\n\nThe link works once and expires in 15 minutes. If you didn't ask for it, you can ignore this email.`,
  });
}
