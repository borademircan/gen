import "server-only";
import { headers } from "next/headers";

/** Gen's public origin for this request (behind nginx the request's own URL is the internal one). */
export async function publicOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host.split(",")[0].trim()}`;
}
