import { describe, expect, it } from "vitest";
import { liveStream } from "./live-stream";

describe("live build stream", () => {
  it("sends each change once, then ends when the build is over", async () => {
    const states = [{ n: 1 }, { n: 1 }, { n: 2 }, { n: 3, over: true }];
    let i = 0;
    const res = liveStream(() => states[Math.min(i++, states.length - 1)], (v) => Boolean((v as { over?: boolean } | null)?.over));
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(res.headers.get("x-accel-buffering")).toBe("no");
    const text = await res.text();
    const events = text.split("\n\n").filter((e) => e.startsWith("data: ")).map((e) => JSON.parse(e.slice(6)).build.n);
    expect(events).toEqual([1, 2, 3]);
  });
});
