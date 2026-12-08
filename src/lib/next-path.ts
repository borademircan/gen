// Where to go after signing in. Only a path on this site (query allowed, e.g. /setup?step=email),
// so a sign-in link can't be used to send someone to another site.
export function safeNextPath(next: unknown): string {
  if (typeof next !== "string" || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return "/";
  const base = "http://gen.invalid";
  try {
    const u = new URL(next, base);
    const path = u.pathname + u.search;
    // "/.//evil.com" normalises to "//evil.com", which a browser would treat as another site.
    if (u.origin !== base || path.startsWith("//")) return "/";
    return path;
  } catch {
    return "/";
  }
}
