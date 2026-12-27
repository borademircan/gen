import "server-only";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { z } from "zod";
import type { User } from "@/db/schema";
import { MAX_SHOT_HEIGHT, screenshotUrlPage } from "@/lib/animation/render";
import { InputError } from "@/lib/generations";
import { createUpload } from "@/lib/uploads";

// Screenshots of webpages anywhere on the internet (for the Assistant: "show me example.com").
// The browser runs on Gen's own server, so it may only reach public addresses: every request it makes
// (the page, its redirects, its images and scripts) is checked, and anything that resolves to a
// private, loopback, link-local or otherwise internal address (the server itself, the database, the
// home network) is refused.

/** True for an IP address that isn't on the public internet. */
export function isPrivateIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
      (a === 169 && b === 254) || // link-local (cloud metadata)
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  if (v === 6) {
    const x = ip.toLowerCase();
    const mapped = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    return x === "::" || x === "::1" || /^f[cd]/.test(x) || /^fe[89ab]/.test(x) || x.startsWith("ff") || x.startsWith("64:ff9b:") || x.startsWith("2001:db8");
  }
  return true;
}

const verdicts = new Map<string, { ok: boolean; at: number }>();

/** Whether the browser may load this address: http(s), no login in it, and a host on the public internet. */
export async function isPublicUrl(raw: string): Promise<boolean> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  if (u.username || u.password) return false;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local") || !host.includes(".") && !isIP(host)) return false;
  const known = verdicts.get(host);
  if (known && Date.now() - known.at < 60_000) return known.ok;
  let ok: boolean;
  try {
    const all = isIP(host) ? [{ address: host }] : await lookup(host, { all: true, verbatim: true });
    ok = all.length > 0 && all.every((a) => !isPrivateIp(a.address));
  } catch {
    ok = false;
  }
  verdicts.set(host, { ok, at: Date.now() });
  return ok;
}

const input = z.object({
  url: z.string().trim().min(4).max(2000),
  device: z.enum(["desktop", "tablet", "phone"]).default("desktop"),
  part: z.enum(["full", "screen"]).default("screen"),
  seconds: z.number().min(0).max(20).default(2),
});
const DEVICES = { desktop: [1280, 800], tablet: [768, 1024], phone: [390, 844] } as const;

/** A screenshot of a public webpage, saved to the library (PNG), with the picture for the Assistant to see. */
export async function screenshotUrl(user: User, raw: unknown) {
  const parsed = input.safeParse(raw ?? {});
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const t = parsed.data;
  const url = /^https?:\/\//i.test(t.url) ? t.url : `https://${t.url}`;
  if (!(await isPublicUrl(url))) throw new InputError("Gen can only open public web addresses (http or https on the internet), not ones on this server or a private network");
  const [width, height] = DEVICES[t.device];
  const shot = await screenshotUrlPage(url, { width, height, full: t.part === "full", seconds: t.seconds, allow: isPublicUrl, mobile: t.device === "phone" });
  const host = new URL(shot.finalUrl).hostname.replace(/^www\./, "");
  const asset = await createUpload(user, new File([new Uint8Array(shot.png)], `${host.replace(/[^\w.-]+/g, "-").slice(0, 50)}.png`, { type: "image/png" }), { private: false });
  return { asset, png: shot.png, width, height: t.part === "full" ? Math.min(shot.height, MAX_SHOT_HEIGHT) : height, title: shot.title, finalUrl: shot.finalUrl, blocked: shot.blocked };
}
