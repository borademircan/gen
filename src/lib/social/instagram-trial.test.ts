import { afterEach, describe, expect, it, vi } from "vitest";
import { igValue } from "./ig-values";
import { igCarousel, igCarouselItem, igContainer, igPostStatsEach, MetaError } from "./meta";

// Instagram's answers are mocked: nothing reaches Meta, nothing is published.
afterEach(() => vi.unstubAllGlobals());

type Call = { url: URL; body: URLSearchParams };
/** Records each call; `reply` answers it (a JSON body, or [body, status]). */
function meta(reply: (c: Call) => unknown) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (u: string, init?: RequestInit) => {
      const c = { url: new URL(u), body: new URLSearchParams(String(init?.body ?? "")) };
      calls.push(c);
      const r = reply(c);
      const [body, status] = Array.isArray(r) ? r : [r, 200];
      return new Response(JSON.stringify(body), { status });
    }),
  );
  return calls;
}
const refuse = (message: string, code = 100) => [{ error: { message, code } }, 400];

describe("Instagram trial reels", () => {
  it("makes a REELS container with trial_params, graduated by hand", async () => {
    const calls = meta(() => ({ id: "c1" }));
    expect(await igContainer({ token: "t" }, "ig1", { type: "video", url: "https://x/b.mp4" }, "Version B", true, true)).toBe("c1");
    const b = calls[0].body;
    expect(b.get("media_type")).toBe("REELS");
    expect(JSON.parse(b.get("trial_params")!)).toEqual({ graduation_strategy: "MANUAL" });
    expect(b.get("is_ai_generated")).toBe("true");
  });
  it("a normal reel has no trial_params", async () => {
    const calls = meta(() => ({ id: "c2" }));
    await igContainer({ token: "t" }, "ig1", { type: "video", url: "https://x/a.mp4" }, "Hi");
    expect(calls[0].body.has("trial_params")).toBe(false);
  });
  it("refuses a trial that isn't a video, before calling Instagram", async () => {
    const calls = meta(() => ({ id: "x" }));
    await expect(igContainer({ token: "t" }, "ig1", { type: "image", url: "https://x/a.jpg" }, "Hi", false, true)).rejects.toThrow(/has to be a video/);
    expect(calls).toHaveLength(0);
  });
});

describe("the AI label on a carousel", () => {
  it("is set on the carousel container only, never on its files (Instagram refuses it there)", async () => {
    const calls = meta(({ body }) => (body.get("is_carousel_item") === "true" && body.has("is_ai_generated") ? refuse("is_ai_generated not allowed on carousel children") : { id: `c${body.get("media_type") ?? "i"}` }));
    await igCarouselItem({ token: "t" }, "ig1", { type: "image", url: "https://x/1.jpg" });
    await igCarouselItem({ token: "t" }, "ig1", { type: "video", url: "https://x/2.mp4" });
    await igCarousel({ token: "t" }, "ig1", ["a", "b"], "Hi", true);
    expect(calls.map((c) => c.body.has("is_ai_generated"))).toEqual([false, false, true]);
    expect(calls[2].body.get("media_type")).toBe("CAROUSEL");
    expect(calls[2].body.get("children")).toBe("a,b");
  });
});

describe("a post's numbers, keeping the rest when one is refused", () => {
  const values = (metrics: string) => ({ data: metrics.split(",").map((name, i) => ({ name, values: [{ value: 10 + i }] })) });

  it("asks for skip rate and reposts on their own, and leaves out a refused one", async () => {
    const calls = meta(({ url }) => {
      const m = url.searchParams.get("metric")!;
      return m === "reposts" ? refuse("(#100) reposts is not available with Instagram Login") : values(m);
    });
    const got = await igPostStatsEach({ token: "t" }, "m1", ["views", "likes"], ["reels_skip_rate", "reposts"]);
    expect(got).toEqual({ views: 10, likes: 11, reels_skip_rate: 10 });
    expect(calls.map((c) => c.url.searchParams.get("metric"))).toEqual(["views,likes", "reels_skip_rate", "reposts"]);
  });
  it("asks one by one when Instagram refuses the whole call", async () => {
    meta(({ url }) => {
      const m = url.searchParams.get("metric")!;
      return m.includes(",") || m === "total_interactions" ? refuse("An unknown error has occurred.", 1) : values(m);
    });
    expect(await igPostStatsEach({ token: "t" }, "m1", ["views", "total_interactions", "saved"])).toEqual({ views: 10, saved: 10 });
  });
  it("still stops on a sign-in Instagram no longer takes", async () => {
    meta(() => refuse("Error validating access token", 190));
    await expect(igPostStatsEach({ token: "t" }, "m1", ["views"], ["reposts"])).rejects.toBeInstanceOf(MetaError);
  });
  it("keeps the skip rate as a percentage, and watch time in seconds", () => {
    expect(igValue("skipRate", 0.374)).toBe(37.4);
    expect(igValue("skipRate", 41.26)).toBe(41.3);
    expect(igValue("avgWatchS", 7300)).toBe(7.3);
    expect(igValue("views", undefined)).toBeNull();
  });
});
