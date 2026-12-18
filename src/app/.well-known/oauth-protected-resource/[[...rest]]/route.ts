import { resourceMetadata } from "@/lib/oauth";

// Which server signs apps in to /api/mcp (RFC 9728), also at /.well-known/oauth-protected-resource/api/mcp.
export function GET() {
  return Response.json(resourceMetadata(), { headers: { "Access-Control-Allow-Origin": "*" } });
}
