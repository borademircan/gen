import nodemailer from "nodemailer";
import { refreshSecrets, secret } from "@/lib/secrets";
import { mailFrom } from "@/lib/setup";

export async function sendMagicLink(to: string, link: string) {
  await refreshSecrets();
  const smtpUrl = secret("SMTP_URL"); // Keys page first, then .env
  if (!smtpUrl) {
    // No email set up (skipped in the setup wizard): the link goes to the server log instead.
    // On Docker: docker compose logs app | grep "Sign-in link"
    console.info(`[mail] No email set up. Sign-in link for ${to}: ${link}`);
    return;
  }
  const transport = nodemailer.createTransport(smtpUrl);
  await transport.sendMail({
    from: await mailFrom(),
    to,
    subject: "Your Gen sign-in link",
    text: `Sign in to Gen:\n\n${link}\n\nThe link works once and expires in 15 minutes. If you didn't ask for it, you can ignore this email.`,
  });
}

/** The setup wizard's test: one email to the owner through the given (not yet saved) settings. */
export async function sendTestEmail(smtpUrl: string, from: string, to: string) {
  await nodemailer.createTransport(smtpUrl).sendMail({
    from,
    to,
    subject: "Gen can send email",
    text: "This is the test from Gen's setup. Sign-in links will come from this address.",
  });
}
