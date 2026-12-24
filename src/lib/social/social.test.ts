import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Asset } from "@/db/schema";
import { canServeMeta, mediaLink, openMediaLink } from "./link";
import { connectLinkedIn, createPost, escapeText, LinkedInError, linkedinLogin, uploadMedia } from "./linkedin";
import { comment, connectInstagram, fbPhoto, igPublish, loginUrl, MetaError, NoAnswer, parseMeta } from "./meta";
import { afterPublishError, backoff } from "./runner";
import { localInput, mediaProblem, suggestedTime, type MediaFile } from "./shared";

const files = mkdtempSync(path.join(tmpdir(), "gen-social-"));
beforeAll(() => {
  Object.assign(process.env, {
    LOCAL_STORAGE_DIR: files,
    DATABASE_URL: "postgres://test:test@localhost:1/test",
    REDIS_URL: "redis://localhost:1",
    APP_URL: "https://gen.example.com",
    SESSION_SECRET: "test-only-".repeat(5),
    STORAGE_DRIVER: "local",
  });
});
afterEach(() => vi.unstubAllGlobals());

const answer = (body: unknown, status = 200) => vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));

describe("media links", () => {
  const parts = (url: string) => new URL(url).pathname.replace("/api/social/media/", "").split("/").map(decodeURIComponent);

  it("open the file they were made for, until they end", () => {
    expect(canServeMeta()).toBe(true);
    const now = Date.now();
    const p = parts(mediaLink("generations/a b/0.mp4", now));
    expect(openMediaLink(p, now)).toBe("generations/a b/0.mp4");
    expect(openMediaLink(p, now + 3 * 60 * 60_000)).toBeNull();
  });
  it("open nothing else", () => {
    const [until, sig] = parts(mediaLink("a/0.mp4"));
    expect(openMediaLink([until, sig, "b", "0.mp4"])).toBeNull();
    expect(openMediaLink([String(Number(until) + 1), sig, "a", "0.mp4"])).toBeNull();
    expect(openMediaLink([until, "", "a", "0.mp4"])).toBeNull();
    expect(openMediaLink([])).toBeNull();
  });
});

describe("file rules", () => {
  const file = (f: Partial<MediaFile>): MediaFile => ({ type: "image", contentType: "image/png", width: 1080, height: 1350, durationS: null, bytes: 1000, ...f });
  it("takes 4:5 to 1.91:1 images on Instagram, any shape on Facebook", () => {
    expect(mediaProblem("instagram", file({}))).toBeNull();
    expect(mediaProblem("instagram", file({ width: 1080, height: 1920 }))).toMatch(/4:5/);
    expect(mediaProblem("facebook", file({ width: 1080, height: 1920 }))).toBeNull();
  });
  it("takes MP4 videos of 3 seconds to 15 minutes on Instagram", () => {
    const video = (f: Partial<MediaFile>) => file({ type: "video", contentType: "video/mp4", durationS: 30, ...f });
    expect(mediaProblem("instagram", video({}))).toBeNull();
    expect(mediaProblem("instagram", video({ durationS: 2 }))).toMatch(/3 seconds/);
    expect(mediaProblem("instagram", video({ durationS: 901 }))).toMatch(/15 minutes/);
    expect(mediaProblem("instagram", video({ bytes: 301 * 1024 * 1024 }))).toMatch(/300 MB/);
    expect(mediaProblem("facebook", video({ contentType: "video/webm" }))).toMatch(/WEBM/);
  });
});

describe("times", () => {
  it("offers 18:00 on the episode's day, or an hour from now once that has passed", () => {
    const now = new Date("2026-12-24T12:00");
    expect(localInput(suggestedTime("2026-12-30", now))).toBe("2026-12-30T18:00");
    expect(localInput(suggestedTime("2026-12-01", now))).toBe("2026-12-24T13:00");
    expect(localInput(suggestedTime(null, now))).toBe("2026-12-24T13:00");
  });
});

describe("Meta's answers", () => {
  it("keeps ids too long for a number whole", () => {
    expect(parseMeta('{"user_id":17841400000000001,"n":5}')).toEqual({ user_id: "17841400000000001", n: 5 });
    expect(parseMeta("<html>")).toBeNull();
  });
  it("tells a refusal from no answer", async () => {
    vi.stubGlobal("fetch", answer({ error: { message: "Expired", code: 190 } }, 400));
    await expect(igPublish({ token: "t" }, "1", "2")).rejects.toSatisfy((e) => e instanceof MetaError && e.badToken && !e.passing);
    vi.stubGlobal("fetch", answer("<html>", 502));
    await expect(igPublish({ token: "t" }, "1", "2")).rejects.toBeInstanceOf(NoAnswer);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    await expect(igPublish({ token: "t" }, "1", "2")).rejects.toBeInstanceOf(NoAnswer);
  });
  it("sends the token in a header, never in the address", async () => {
    const fetched = answer({ id: "9", post_id: "1_9" });
    vi.stubGlobal("fetch", fetched);
    expect(await fbPhoto({ token: "page-token", appSecret: "s" }, "1", "https://x/y.jpg", "Hi")).toBe("1_9");
    const [url, init] = fetched.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).not.toContain("page-token");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer page-token");
    expect(String(init.body)).toContain("appsecret_proof=");
  });
  it("asks a Facebook business app by its configuration instead of a list of permissions", () => {
    const q = (configId?: string) => new URL(loginUrl("facebook", { id: "1", secret: "s", configId }, "https://x/cb", "st")).searchParams;
    expect(q().get("scope")).toContain("pages_manage_posts");
    expect(q("77").get("config_id")).toBe("77");
    expect(q("77").has("scope")).toBe(false);
    expect(q("77").has("client_secret")).toBe(false);
  });
  it("connects Instagram through Unified login, and posts on that host", async () => {
    const app = { id: "1", secret: "s", configId: "77" };
    const login = new URL(loginUrl("instagram", app, "https://x/cb", "st"));
    expect(login.host).toBe("www.facebook.com");
    expect(login.searchParams.get("config_id")).toBe("77");
    expect(login.searchParams.get("state")).toBe("st");
    const fetched = vi.fn(async (url: string) =>
      Response.json(url.includes("/oauth/") ? (url.includes("redirect_uri") ? { error: { message: "redirect_uri isn't allowed here", code: 100 } } : { access_token: "t" }) : url.includes("assigned_instagram_accounts") ? { data: [{ id: "178", username: "me" }] } : { id: "9" }),
    );
    vi.stubGlobal("fetch", fetched);
    expect(await connectInstagram(app, "https://x/cb", "code")).toEqual([{ remoteId: "178", name: "@me", token: "t", expiresAt: null }]);
    await comment("instagram", { token: "t", appSecret: "s" }, "5", "Hi");
    await comment("instagram", { token: "t" }, "5", "Hi");
    expect(fetched.mock.calls.slice(-2).map(([url]) => new URL(url).host)).toEqual(["graph.facebook.com", "graph.instagram.com"]);
  });
  it("refuses an Instagram sign-in without permission to publish", async () => {
    vi.stubGlobal("fetch", answer({ data: [{ access_token: "t", user_id: "1", permissions: "instagram_business_basic" }] }));
    await expect(connectInstagram({ id: "1", secret: "s" }, "https://x/cb", "code")).rejects.toThrow(/Permission to publish/);
  });
});

describe("LinkedIn", () => {
  it("keeps the text from being read as markup, and hashtags as hashtags", () => {
    expect(escapeText("Save (this) #AI_agents #1 # x @me \\o/")).toBe("Save \\(this\\) #AI\\_agents #1 \\# x \\@me \\\\o/");
    expect(escapeText("Yapay zekâ #Öğren")).toBe("Yapay zekâ #Öğren");
  });
  it("signs in with permission to post, and names the profile", async () => {
    const app = { id: "a", secret: "s" };
    expect(new URL(linkedinLogin(app, "https://x/cb", "st")).searchParams.get("scope")).toBe("openid profile w_member_social");
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.endsWith("/userinfo") ? { sub: "me1", name: "Me" } : { access_token: "t", expires_in: 5184000, scope: "openid,profile,w_member_social" })));
    expect(await connectLinkedIn(app, "https://x/cb", "code")).toMatchObject([{ remoteId: "me1", name: "Me", token: "t" }]);
    vi.stubGlobal("fetch", answer({ access_token: "t", scope: "openid profile" }));
    await expect(connectLinkedIn(app, "https://x/cb", "code")).rejects.toThrow(/Permission to post/);
  });
  it("needs the new post's id, and tells an ended sign-in and a limit apart", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 201, headers: { "x-restli-id": "urn:li:share:1" } })));
    expect(await createPost({ token: "t" }, "me1", "Hi", "urn:li:image:1")).toBe("urn:li:share:1");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 201 })));
    await expect(createPost({ token: "t" }, "me1", "Hi", "urn:li:image:1")).rejects.toBeInstanceOf(NoAnswer);
    vi.stubGlobal("fetch", answer({ message: "Expired access token", status: 401 }, 401));
    await expect(createPost({ token: "t" }, "me1", "Hi", "urn:li:image:1")).rejects.toSatisfy((e) => e instanceof LinkedInError && e.badToken && afterPublishError("linkedin", e) === "failed");
    expect(afterPublishError("linkedin", new LinkedInError("x", 429))).toBe("retry");
    expect(afterPublishError("linkedin", new LinkedInError("x", 500))).toBe("check");
    expect(afterPublishError("linkedin", new NoAnswer("timeout"))).toBe("check");
  });
  it("sends a video in LinkedIn's parts, in order and without the token", async () => {
    const parts: { size: number; auth: string | null }[] = [];
    let finalized: unknown;
    writeFileSync(path.join(files, "v.mp4"), Buffer.alloc(10));
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      if (init.method === "PUT") {
        parts.push({ size: (init.body as Uint8Array).length, auth: new Headers(init.headers).get("authorization") });
        return new Response(null, { status: 200, headers: { etag: `e${parts.length}` } });
      }
      if (url.includes("finalizeUpload")) {
        finalized = JSON.parse(String(init.body));
        return new Response(null, { status: 200 });
      }
      return Response.json({ value: { video: "urn:li:video:1", uploadToken: "", uploadInstructions: [{ uploadUrl: "https://up/1", firstByte: 0, lastByte: 5 }, { uploadUrl: "https://up/2", firstByte: 6, lastByte: 9 }] } });
    }));
    expect(await uploadMedia({ token: "t" }, "me1", { type: "video", storageKey: "v.mp4" } as Asset)).toBe("urn:li:video:1");
    expect(parts).toEqual([{ size: 6, auth: null }, { size: 4, auth: null }]);
    expect(finalized).toEqual({ finalizeUploadRequest: { video: "urn:li:video:1", uploadToken: "", uploadedPartIds: ["e1", "e2"] } });
  });
});

describe("after a failed publish", () => {
  const err = (code: number | null, status = 400) => new MetaError("x", code, null, status);
  it("never sends again on a guess", () => {
    expect(afterPublishError("facebook", new NoAnswer("timeout"))).toBe("check");
    expect(afterPublishError("facebook", err(1, 500))).toBe("check");
    expect(afterPublishError("instagram", new NoAnswer("timeout"))).toBe("look");
    expect(afterPublishError("instagram", err(2, 500))).toBe("look");
  });
  it("tries again after a rate limit and gives up on a refusal", () => {
    expect(afterPublishError("facebook", err(4))).toBe("retry");
    expect(afterPublishError("facebook", err(100))).toBe("failed");
    expect(afterPublishError("instagram", err(190))).toBe("failed");
  });
  it("waits longer each time, up to 16 minutes", () => {
    expect([1, 2, 3, 4, 9].map((n) => backoff(n) / 60_000)).toEqual([2, 4, 8, 16, 16]);
  });
});
