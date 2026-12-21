import { getCurrentUser } from "@/lib/auth";
import { getGenerationView, TERMINAL_STATUSES } from "@/lib/generations";

// Server-sent events: pushes the generation's state whenever it changes, then closes when it's done.
const POLL_MS = 1000;
const MAX_STREAM_MS = 15 * 60_000;

export async function GET(req: Request, ctx: RouteContext<"/api/generations/[id]/events">) {
  const user = await getCurrentUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  const { id } = await ctx.params;

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) =>
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      let last = "";
      const deadline = Date.now() + MAX_STREAM_MS;
      try {
        while (!req.signal.aborted && Date.now() < deadline) {
          const view = await getGenerationView(id);
          if (!view || (view.privateTo && view.privateTo !== user.id)) {
            send("error", { error: "Not found" });
            break;
          }
          const snapshot = JSON.stringify(view);
          if (snapshot !== last) {
            send("update", view);
            last = snapshot;
          }
          if ((TERMINAL_STATUSES as readonly string[]).includes(view.status)) break;
          await new Promise((r) => setTimeout(r, POLL_MS));
        }
      } catch (e) {
        if (!req.signal.aborted) console.error("[events] stream error", e);
      } finally {
        try {
          controller.close();
        } catch {
          // already closed by the client disconnecting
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
