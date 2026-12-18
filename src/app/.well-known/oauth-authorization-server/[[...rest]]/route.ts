import { authServerMetadata } from "@/lib/oauth";

// OAuth server metadata (RFC 8414), also at the path-suffixed address some apps ask for.
export function GET() {
  return Response.json(authServerMetadata(), { headers: { "Access-Control-Allow-Origin": "*" } });
}
