import { NextResponse } from "next/server";
import { CONNECTOR_INSTRUCTIONS, callConnectorTool, connectorTools } from "@/lib/agent";
import { userForConnectorKey } from "@/lib/connector-keys";
import { env } from "@/lib/env";
import type { User } from "@/db/schema";

// Gen as a Claude connector: an MCP server over Streamable HTTP, stateless, answering each JSON-RPC
// request with JSON. Signed in with a personal key from Settings (Authorization: Bearer gen_…), and
// acting as that person. Add it in claude.ai → Settings → Connectors → Add custom connector.

export const maxDuration = 240;

const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26"];

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

const result = (id: Rpc["id"], value: unknown) => ({ jsonrpc: "2.0", id, result: value });
const error = (id: Rpc["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

async function answer(user: User, m: Rpc, origin: string) {
  switch (m.method) {
    case "initialize": {
      const asked = typeof m.params?.protocolVersion === "string" ? m.params.protocolVersion : "";
      return result(m.id, {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "gen", title: "Gen", version: "1.0.0" },
        instructions: CONNECTOR_INSTRUCTIONS,
      });
    }
    case "ping":
      return result(m.id, {});
    case "tools/list":
      return result(m.id, { tools: connectorTools() });
    case "tools/call": {
      const name = typeof m.params?.name === "string" ? m.params.name : "";
      const out = await callConnectorTool(user, name, m.params?.arguments, origin);
      return result(m.id, { content: [{ type: "text", text: out.content }], isError: Boolean(out.isError) });
    }
    default:
      return error(m.id, -32601, `Unknown method ${m.method ?? ""}`);
  }
}

export async function POST(req: Request) {
  const user = await userForConnectorKey(req.headers.get("authorization"));
  if (!user) {
    return NextResponse.json(error(null, -32001, "Sign in with a Gen connector key (Settings → API keys → Connector), or connect with OAuth"), {
      status: 401,
      // Where apps find how to sign in (OAuth), per the MCP authorization spec.
      headers: { "WWW-Authenticate": `Bearer resource_metadata="${env().APP_URL.replace(/\/$/, "")}/.well-known/oauth-protected-resource"` },
    });
  }
  const body = (await req.json().catch(() => undefined)) as Rpc | Rpc[] | undefined;
  if (!body || typeof body !== "object") return NextResponse.json(error(null, -32700, "Parse error"), { status: 400 });
  const origin = env().APP_URL.replace(/\/$/, "");
  const messages = Array.isArray(body) ? body : [body];
  const replies = [];
  for (const m of messages) {
    // Notifications and responses get no answer.
    if (!m || typeof m !== "object" || m.id === undefined || m.id === null || typeof m.method !== "string") continue;
    try {
      replies.push(await answer(user, m, origin));
    } catch (e) {
      console.error("[mcp] request failed", e);
      replies.push(error(m.id, -32603, "That failed on the server"));
    }
  }
  if (!replies.length) return new Response(null, { status: 202 });
  return NextResponse.json(Array.isArray(body) ? replies : replies[0]);
}

// No server-to-client stream and no sessions: Streamable HTTP lets a server say so.
export function GET() {
  return new Response(null, { status: 405, headers: { Allow: "POST" } });
}
export function DELETE() {
  return new Response(null, { status: 405, headers: { Allow: "POST" } });
}
