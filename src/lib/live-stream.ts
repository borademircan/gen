import "server-only";

// A live view's updates as a stream (server-sent events) instead of polling: the state is read every
// 100 ms and sent only when it has changed, so what the agents do shows up within a tenth of a second.
// Ends when `over` says the state is final, or after 15 minutes (the page then polls or reconnects).

const TICK_MS = 100;
const MAX_MS = 15 * 60_000;

export function liveStream<T>(read: () => Promise<T | null> | T | null, over: (v: T | null) => boolean): Response {
  const enc = new TextEncoder();
  let stop = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const started = Date.now();
      let last = "";
      let idle = 0;
      try {
        while (!stop && Date.now() - started < MAX_MS) {
          const v = await read();
          const json = JSON.stringify({ build: v ?? null });
          if (json !== last) {
            controller.enqueue(enc.encode(`data: ${json}\n\n`));
            last = json;
            idle = 0;
          } else if (++idle % 150 === 0) controller.enqueue(enc.encode(": still here\n\n")); // keeps proxies from closing it
          if (over(v)) break;
          await new Promise((r) => setTimeout(r, TICK_MS));
        }
      } catch {
        // The reader went away; nothing to do.
      }
      try {
        controller.close();
      } catch {
        // Already closed.
      }
    },
    cancel() {
      stop = true;
    },
  });
  return new Response(stream, {
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store, no-transform", connection: "keep-alive", "x-accel-buffering": "no" },
  });
}
