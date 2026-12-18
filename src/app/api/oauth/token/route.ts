import { exchangeCode, OAuthError } from "@/lib/oauth";

// Swaps the approval page's one-time code for a token.
export async function POST(req: Request) {
  const type = req.headers.get("content-type") ?? "";
  const form = type.includes("application/json")
    ? new URLSearchParams(Object.entries((await req.json().catch(() => ({}))) as Record<string, string>).map(([k, v]) => [k, String(v)]))
    : new URLSearchParams(await req.text());
  const headers = { "Cache-Control": "no-store" };
  try {
    return Response.json(await exchangeCode(form), { headers });
  } catch (e) {
    if (e instanceof OAuthError) return Response.json({ error: e.code, error_description: e.message }, { status: 400, headers });
    throw e;
  }
}
