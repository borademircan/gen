// The setup wizard asks for the mail server as separate fields; Gen stores it as one SMTP URL
// (SMTP_URL) and the sender as one "Name <email>" string. These convert between the two.

export type SmtpFields = { host: string; port: string; user: string };

/** The parts of an SMTP URL that are safe to show again (never the password). */
export function parseSmtpUrl(url: string | null | undefined): SmtpFields | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "smtp:" && u.protocol !== "smtps:") return null;
    return { host: u.hostname, port: u.port || (u.protocol === "smtps:" ? "465" : "587"), user: decodeURIComponent(u.username) };
  } catch {
    return null;
  }
}

/**
 * Builds the SMTP URL. Port 465 uses TLS from the start (smtps); any other port upgrades with
 * STARTTLS. An empty password keeps the one in `current`.
 */
export function buildSmtpUrl(f: SmtpFields & { pass: string }, current?: string | null): string {
  const host = f.host.trim();
  const port = f.port.trim() || "465";
  if (!host || /[\s/@:]/.test(host)) throw new Error("Enter the mail server's host name, e.g. smtp.resend.com.");
  if (!/^\d{1,5}$/.test(port) || Number(port) > 65535) throw new Error("The port is a number, usually 465 or 587.");
  let pass = f.pass;
  if (!pass && current) {
    try {
      pass = decodeURIComponent(new URL(current).password);
    } catch {
      pass = "";
    }
  }
  if (!f.user.trim() || !pass) throw new Error("Enter the user name and password (or API key) from your email provider.");
  const scheme = port === "465" ? "smtps" : "smtp";
  return `${scheme}://${encodeURIComponent(f.user.trim())}:${encodeURIComponent(pass)}@${host}:${port}`;
}

/** "Gen <hi@example.com>" → { name: "Gen", email: "hi@example.com" }. */
export function splitFrom(from: string): { name: string; email: string } {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(from);
  return m ? { name: m[1].trim(), email: m[2].trim() } : { name: "", email: from.trim() };
}

export function joinFrom(name: string, email: string): string {
  const n = name.trim().replace(/["<>]/g, "");
  const e = email.trim();
  if (!e) return "";
  return n ? `${n} <${e}>` : e;
}
