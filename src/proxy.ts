import { NextResponse, type NextRequest } from "next/server";

// Optimistic check only (cookie present). Real session validation happens in server code.
const SESSION_COOKIE = "mf_session"; // keep in sync with src/lib/session.ts
// /api/mcp signs in with a connector key instead of the cookie, and checks it itself. The OAuth
// pages are for apps connecting to it (/oauth/authorize sends signed-out people to sign in itself).
// /vendor/three/ is the public three.js that sandboxed 3D pages load without cookies. /s/ is share
// links (a 3D page someone shared, checked by its own page: lib/three/share.ts). /api/social/media/ is
// where Meta fetches a post's file, and /api/social/analytics/ where an agent leaves LinkedIn's export,
// each with a signed link that ends (lib/social/link.ts).
const PUBLIC_PREFIXES = ["/vendor/three/", "/s/", "/login", "/setup", "/auth/", "/api/webhooks/", "/api/social/media/", "/api/social/analytics/", "/landing", "/api/mcp", "/api/oauth/", "/oauth/", "/.well-known/"];

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC_PREFIXES.some((p) => pathname.startsWith(p))) return NextResponse.next();
  if (req.cookies.has(SESSION_COOKIE)) return NextResponse.next();
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.redirect(new URL("/login", req.url));
}

export const config = {
  // /api/uploads, /api/characters and /api/stt are skipped: proxy buffers request bodies up to
  // 10 MB and would cut larger uploads short. Those routes check the session themselves.
  // The service worker, the app manifest and its icons load without a session (phones fetch them on their own).
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|sw.js|manifest.webmanifest|icon-192.png|icon-512.png|apple-touch-icon.png|api/uploads|api/characters|api/stt).*)"],
};
