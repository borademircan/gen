import { OAuthError, registerClient } from "@/lib/oauth";

// Dynamic client registration (RFC 7591): ChatGPT and Claude register themselves before signing in.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return Response.json({ error: "invalid_client_metadata", error_description: "JSON body required" }, { status: 400 });
  try {
    return Response.json(await registerClient(body), { status: 201 });
  } catch (e) {
    if (e instanceof OAuthError) return Response.json({ error: e.code, error_description: e.message }, { status: 400 });
    throw e;
  }
}
