import { NextResponse } from "next/server";
import { appPage, getSession, runTurn } from "@/lib/agent";
import { getCurrentUser } from "@/lib/auth";
import { InputError } from "@/lib/generations";

// A turn can take several model calls and tool runs.
export const maxDuration = 300;

// { text, page?, attachments? (asset ids of your uploads) } → runs one assistant turn, streamed as server-sent events:
//   message (a saved message), delta (reply text as it's written), tool (a tool call started),
//   then done { session } or error { error, session }.
// If the browser goes away mid-turn, the turn still finishes and is saved.
export async function POST(req: Request, ctx: RouteContext<"/api/agent/sessions/[id]/messages">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { text?: unknown; page?: unknown; attachments?: unknown; tz?: unknown } | null;
  const text = typeof body?.text === "string" ? body.text : "";
  // The page the person has open (a path in this app), so "this project" means something.
  const page = appPage(body?.page);

  const attachments = Array.isArray(body?.attachments) ? body.attachments.filter((x): x is string => typeof x === "string") : [];

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let open = true;
      const send = (event: string, data: unknown) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          open = false; // the browser disconnected; keep running so the turn is saved
        }
      };
      try {
        await runTurn(user, id, text, (e) => send(e.type, e), { page, attachments, tz: typeof body?.tz === "string" ? body.tz.slice(0, 64) : undefined });
        send("done", { session: await getSession(user, id) });
      } catch (e) {
        if (!(e instanceof InputError)) console.error("[agent] turn failed", e);
        send("error", { error: e instanceof InputError ? e.message : "Something went wrong", session: await getSession(user, id) });
      } finally {
        if (open) {
          try {
            controller.close();
          } catch {
            // already closed
          }
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
