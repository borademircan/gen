import { strToU8, zipSync } from "fflate";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import type { Asset } from "@/db/schema";
import { analyticsUploadLink, canServeMeta, mediaLink, openAnalyticsLink, openMediaLink } from "./link";
import { coveredDays } from "./stats";
import { linkedinPostId, readLinkedInExport } from "./linkedin-export";
import { connectLinkedIn, createPost, escapeText, LinkedInError, linkedinLogin, uploadMedia } from "./linkedin";
import { comment, connectInstagram, fbPhoto, igContainer, igPublish, igStoryItem, loginUrl, MetaError, NoAnswer, parseMeta } from "./meta";
import { afterPublishError, backoff } from "./runner";
import { aiLineProblem, localInput, mediaProblem, postText, suggestedTime, textProblem, type MediaFile } from "./shared";
import { jpegBytes } from "./media";
import { accessToken, channelDays, channelVideos, connectYouTube, makePublic, uploadVideo, videoState, YouTubeError, youtubeLogin } from "./youtube";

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

describe("AI label", () => {
  it("adds the line only where the API has no label of its own, once", () => {
    expect(postText("linkedin", " Hi ", true, "image")).toBe("Hi\n\nMade with AI");
    expect(postText("facebook", "Hi", true, "video")).toBe("Hi\n\nMade with AI");
    expect(postText("facebook", "Hi", true, "image")).toBe("Hi");
    expect(postText("instagram", "Hi", true, "video")).toBe("Hi");
    expect(postText("linkedin", "Hi", false, "image")).toBe("Hi");
    expect(postText("linkedin", "Hi. made with AI", true, "image")).toBe("Hi. made with AI");
    expect(postText("youtube", "Hi", true, "video")).toBe("Hi");
  });
  it("says when the line would take the text over the platform's limit", () => {
    expect(aiLineProblem("linkedin", "x".repeat(2990), true, "image")).toMatch(/over 3,000/);
    expect(aiLineProblem("linkedin", "x".repeat(2990), false, "image")).toBeNull();
    expect(aiLineProblem("instagram", "x".repeat(2199), true, "image")).toBeNull();
  });
  it("asks Instagram for its label, and makes a story frame without it when Instagram won't take it there", async () => {
    const calls: URLSearchParams[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => {
      const body = new URLSearchParams(String(init.body));
      calls.push(body);
      return body.has("is_ai_generated") && body.get("media_type") === "STORIES"
        ? new Response(JSON.stringify({ error: { message: "(#100) Param is_ai_generated is not supported", code: 100 } }), { status: 400 })
        : new Response(JSON.stringify({ id: "c1" }));
    }));
    expect(await igContainer({ token: "t" }, "ig1", { type: "image", url: "https://x/a.jpg" }, "Hi", true)).toBe("c1");
    expect(calls[0].get("is_ai_generated")).toBe("true");
    expect(await igStoryItem({ token: "t" }, "ig1", { type: "image", url: "https://x/a.jpg" }, true)).toBe("c1");
    expect(calls.slice(1).map((c) => c.has("is_ai_generated"))).toEqual([true, false]);
    await igContainer({ token: "t" }, "ig1", { type: "image", url: "https://x/a.jpg" }, "Hi");
    expect(calls[3].has("is_ai_generated")).toBe(false);
  });
  it("marks the image copy as AI-made in its metadata", async () => {
    writeFileSync(path.join(files, "ai.png"), await sharp({ create: { width: 8, height: 8, channels: 3, background: "#f00" } }).png().toBuffer());
    const of = async (ai: boolean) => (await sharp(await jpegBytes({ storageKey: "ai.png" } as Asset, ai)).metadata()).xmp?.toString() ?? "";
    expect(await of(true)).toContain("digitalsourcetype/trainedAlgorithmicMedia");
    expect(await of(false)).toBe("");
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
    expect(await uploadMedia({ token: "t" }, "me1", { type: "video", storageKey: "v.mp4" } as Asset)).toEqual({ id: "urn:li:video:1", note: null });
    expect(parts).toEqual([{ size: 6, auth: null }, { size: 4, auth: null }]);
    expect(finalized).toEqual({ finalizeUploadRequest: { video: "urn:li:video:1", uploadToken: "", uploadedPartIds: ["e1", "e2"] } });
  });
  it("sends the thumbnail with a video, and the video without it when LinkedIn says no", async () => {
    writeFileSync(path.join(files, "v.mp4"), Buffer.alloc(10));
    writeFileSync(path.join(files, "c.png"), await sharp({ create: { width: 9, height: 16, channels: 3, background: "#fff" } }).png().toBuffer());
    const go = async (thumbStatus: number) => {
      const asked: boolean[] = [];
      const thumbs: { family: string | null; auth: string | null; jpeg: boolean }[] = [];
      vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
        const h = new Headers(init.headers);
        if (url === "https://up/thumb") {
          const b = init.body as Uint8Array;
          thumbs.push({ family: h.get("media-type-family"), auth: h.get("authorization"), jpeg: b[0] === 0xff && b[1] === 0xd8 });
          return new Response(null, { status: thumbStatus });
        }
        if (init.method === "PUT") return new Response(null, { status: 200, headers: { etag: "e" } });
        if (url.includes("finalizeUpload")) return new Response(null, { status: 200 });
        const { uploadThumbnail } = (JSON.parse(String(init.body)) as { initializeUploadRequest: { uploadThumbnail: boolean } }).initializeUploadRequest;
        asked.push(uploadThumbnail);
        return Response.json({ value: { video: `urn:li:video:${asked.length}`, uploadInstructions: [{ uploadUrl: "https://up/1", firstByte: 0, lastByte: 9 }], ...(uploadThumbnail ? { thumbnailUploadUrl: "https://up/thumb" } : {}) } });
      }));
      const out = await uploadMedia({ token: "t" }, "me1", { type: "video", storageKey: "v.mp4" } as Asset, { type: "image", storageKey: "c.png" } as Asset);
      return { out, asked, thumbs };
    };
    expect(await go(201)).toEqual({ out: { id: "urn:li:video:1", note: null }, asked: [true], thumbs: [{ family: "STILLIMAGE", auth: null, jpeg: true }] });
    const no = await go(400);
    expect(no.asked).toEqual([true, false]);
    expect(no.out).toEqual({ id: "urn:li:video:2", note: expect.stringContaining("didn't take the thumbnail") });
  });
});

/** A file shaped like LinkedIn's export: text cells through sharedStrings, sheets found by name. */
function exportFile(sheets: Record<string, string[][]>) {
  const strings: string[] = [];
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const parts: Record<string, Uint8Array> = {};
  const names = Object.keys(sheets);
  names.forEach((name, i) => {
    const rows = sheets[name].map((r, y) => (r.length ? `<row r="${y + 1}">${r.map((v, x) => `<c r="${String.fromCharCode(65 + x)}${y + 1}" t="s" s="0"><v>${strings.push(v) - 1}</v></c>`).join("")}</row>` : `<row r="${y + 1}"/>`));
    parts[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(`<worksheet><sheetData>${rows.join("")}</sheetData></worksheet>`);
  });
  parts["xl/workbook.xml"] = strToU8(`<workbook><sheets>${names.map((x, i) => `<sheet name="${x}" r:id="rId${i + 3}" sheetId="${i + 1}"/>`).join("")}</sheets></workbook>`);
  parts["xl/_rels/workbook.xml.rels"] = strToU8(`<Relationships>${names.map((_, i) => `<Relationship Id="rId${i + 3}" Type="x" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`);
  parts["xl/sharedStrings.xml"] = strToU8(`<sst>${strings.map((s) => (s ? `<si><t>${esc(s)}</t></si>` : "<si><t/></si>")).join("")}</sst>`);
  return zipSync(parts);
}
const EXPORT = {
  DISCOVERY: [["Overall Performance", "12/1/2026 - 12/2/2026"], ["Impressions", "1,250"], ["Members reached", "300"]],
  ENGAGEMENT: [["Date", "Impressions", "Engagements"], ["12/1/2026", "1,200", "7"], ["12/2/2026", "50", "0"]],
  "MOST RECENT POSTS": [
    ["Post URL", "Post Publish Date", "Post type", "Impressions", "Members reached", "Avg watch time", "Reactions", "Comments", "Reposts", "Saves"],
    ["https://www.linkedin.com/posts/me_hello-world-ugcPost-7000000000000000001-aB_c", "12/1/2026", "Video", "62", "40", "1m 30s", "4", "1", "0", ""],
    ["javascript:alert(1)-share-7000000000000000002", "12/1/2026", "Video", "1", "1", "", "0", "0", "0", "0"],
  ],
  FOLLOWERS: [["Total followers on 12/2/2026:", "1,573"], [], ["Date", "New followers"], ["12/1/2026", "2"], ["12/2/2026", "0"]],
};

describe("LinkedIn's export", () => {
  it("reads days, followers, reach and posts", () => {
    const r = readLinkedInExport(exportFile(EXPORT));
    expect(r.days).toEqual([
      { day: "2026-12-01", metrics: { views: 1200, interactions: 7, newFollowers: 2 } },
      { day: "2026-12-02", metrics: { views: 50, interactions: 0, newFollowers: 0, followers: 1573, reached: 300, reachedDays: 2 } },
    ]);
    expect(r.posts).toHaveLength(1);
    expect(r.posts[0]).toMatchObject({ remoteId: "7000000000000000001", title: "hello world", kind: "Video", metrics: { views: 62, reached: 40, likes: 4, comments: 1, shares: 0, avgWatchS: 90 } });
    expect(r.posts[0].metrics).not.toHaveProperty("saves");
  });
  it("refuses other files, and dates it can't be sure of", () => {
    expect(() => readLinkedInExport(new Uint8Array([1, 2, 3]))).toThrow(/isn't LinkedIn's/);
    expect(() => readLinkedInExport(exportFile({ Sheet1: [["a"]] }))).toThrow(/isn't LinkedIn's/);
    expect(() => readLinkedInExport(exportFile({ ...EXPORT, ENGAGEMENT: [["Date", "Impressions", "Engagements"], ["24/12/2026", "1", "1"]] }))).toThrow(/month\/day/);
  });
  it("matches a post Gen sent to the same post in the file", () => {
    expect(linkedinPostId("urn:li:ugcPost:7000000000000000001")).toBe("7000000000000000001");
    expect(linkedinPostId("urn:li:share:7000000000000000001")).toBe("7000000000000000001");
  });
  it("takes a file only through a fresh, unchanged link", () => {
    const key = analyticsUploadLink("u1", 1000).split("/").pop()!;
    expect(openAnalyticsLink(key, 2000)).toBe("u1");
    expect(openAnalyticsLink(key, 1000 + 16 * 60_000)).toBeNull();
    expect(openAnalyticsLink(key.replace("u1", "u2"), 2000)).toBeNull();
  });
});

describe("YouTube", () => {
  const app = { id: "1.apps.googleusercontent.com", secret: "s" };
  const video = { type: "video", contentType: "video/mp4", storageKey: "yt.mp4" } as Asset;
  const text = { title: "Hi", description: "", tags: "#one, two", altered: true };
  /** Answers each call in turn, and keeps what was asked. */
  const inTurn = (...answers: (() => Response)[]) => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      calls.push({ url, init });
      return answers[calls.length - 1]();
    });
    return calls;
  };
  const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status });
  const session = () => new Response("", { headers: { location: "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=x" } });

  it("asks for a lasting sign-in, and refuses one with a permission unticked", async () => {
    const u = new URL(youtubeLogin(app, "https://gen.example.com/cb", "st"));
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("scope")).toContain("youtube.force-ssl");
    inTurn(json({ access_token: "a", refresh_token: "r", scope: "https://www.googleapis.com/auth/youtube.readonly" }));
    await expect(connectYouTube(app, "https://gen.example.com/cb", "c")).rejects.toThrow(/permission/);
  });
  it("keeps the lasting token, and names the channel", async () => {
    const scope = u(youtubeLogin(app, "x", "y"));
    const calls = inTurn(json({ access_token: "a", refresh_token: "r", scope }), json({ items: [{ id: "UC1", snippet: { title: "Me" } }] }));
    expect(await connectYouTube(app, "https://gen.example.com/cb", "c")).toEqual([{ remoteId: "UC1", name: "Me", token: "r", expiresAt: null }]);
    expect(calls[1].url).not.toContain("a=");
  });
  const u = (url: string) => new URL(url).searchParams.get("scope");
  it("says when the sign-in ended, and reuses a token that still works", async () => {
    inTurn(json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, 400));
    await expect(accessToken(app, "old")).rejects.toMatchObject({ badToken: true, passing: false });
    const calls = inTurn(json({ access_token: "a", expires_in: 3600 }));
    expect([await accessToken(app, "good"), await accessToken(app, "good")]).toEqual(["a", "a"]);
    expect(calls).toHaveLength(1);
  });
  it("uploads as private, and after a lost answer asks what arrived instead of sending again", async () => {
    writeFileSync(path.join(files, "yt.mp4"), "0123456789");
    const calls = inTurn(session, () => {
      throw new TypeError("fetch failed");
    }, json({ id: "vid" }, 201));
    expect(await uploadVideo({ token: "t" }, video, text)).toBe("vid");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ snippet: { title: "Hi", description: "", tags: ["one", "two"] }, status: { privacyStatus: "private", containsSyntheticMedia: true } });
    expect((calls[1].init.headers as Record<string, string>)["content-range"]).toBe("bytes 0-9/10");
    expect((calls[2].init.headers as Record<string, string>)["content-range"]).toBe("bytes */10");
    expect(calls[2].init.body).toBeUndefined();
  }, 10_000);
  it("carries on from what YouTube has", async () => {
    const calls = inTurn(session, () => new Response(null, { status: 308, headers: { range: "bytes=0-3" } }), json({ id: "vid" }));
    await uploadVideo({ token: "t" }, video, text);
    expect((calls[2].init.headers as Record<string, string>)["content-range"]).toBe("bytes 4-9/10");
  });
  it("waits for processing, sees a video that is already out, and one that failed", async () => {
    const state = async (status: object, processingStatus?: string) => {
      inTurn(json({ items: [{ status, processingDetails: { processingStatus } }] }));
      return (await videoState({ token: "t" }, "v")).state;
    };
    expect(await state({ uploadStatus: "uploaded", privacyStatus: "private" }, "processing")).toBe("working");
    expect(await state({ uploadStatus: "processed", privacyStatus: "private" }, "succeeded")).toBe("ready");
    expect(await state({ uploadStatus: "processed", privacyStatus: "public" })).toBe("public");
    expect(await state({ uploadStatus: "rejected", rejectionReason: "duplicate" })).toBe("error");
  });
  it("doesn't call a video published when YouTube kept it private", async () => {
    inTurn(json({ status: { privacyStatus: "private" } }));
    await expect(makePublic({ token: "t" }, "v", {})).rejects.toThrow(/private/);
  });
  it("tells a used-up quota from a refusal", async () => {
    inTurn(json({ error: { code: 403, message: 'The request cannot be completed because you have exceeded your <a href="/x">quota</a>.', errors: [{ reason: "quotaExceeded" }] } }, 403));
    const e = await videoState({ token: "t" }, "v").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(YouTubeError);
    expect(e).toMatchObject({ limited: true, message: "The request cannot be completed because you have exceeded your quota." });
    expect(afterPublishError("youtube", e)).toBe("look");
  });
  it("reads each day by its column's name", async () => {
    inTurn(json({ columnHeaders: ["day", "likes", "views", "comments", "shares", "subscribersGained", "subscribersLost", "estimatedMinutesWatched"].map((name) => ({ name })), rows: [["2026-12-01", 3, 90, 1, 0, 2, 1, 45]] }));
    expect(await channelDays({ token: "t" }, "2026-12-01", "2026-12-02")).toEqual([{ day: "2026-12-01", metrics: { views: 90, interactions: 4, newFollowers: 2, lostFollowers: 1, watchMin: 45 } }]);
  });
  it("counts the views its report by day doesn't have yet from the videos themselves", async () => {
    const v = (id: string, viewCount: string, privacyStatus = "public") => ({ id, snippet: { title: id, publishedAt: "2026-12-24T10:00:00Z" }, status: { privacyStatus }, statistics: { viewCount } });
    inTurn(
      json({ items: [{ statistics: { subscriberCount: "5" }, contentDetails: { relatedPlaylists: { uploads: "UU1" } } }] }),
      json({ items: ["new", "old", "less", "hidden"].map((videoId) => ({ contentDetails: { videoId } })) }),
      json({ items: [v("new", "12"), v("old", "40"), v("less", "8"), v("hidden", "99", "private")] }),
      json({ columnHeaders: ["video", "views"].map((name) => ({ name })), rows: [["old", 37], ["less", 9]] }),
    );
    const { videos } = await channelVideos({ token: "t" }, "UC1", "2026-12-24");
    expect(videos.map((x) => [x.id, x.late])).toEqual([["new", 12], ["old", 3], ["less", 0]]);
  });
  it("takes videos only, Shorts that are tall and up to 3 minutes, and no < or >", () => {
    const f: MediaFile = { type: "video", contentType: "video/mp4", width: 1080, height: 1920, durationS: 60, bytes: 1000 };
    expect(mediaProblem("youtube", { ...f, type: "image" })).toMatch(/takes videos/);
    expect(mediaProblem("youtube", { ...f, width: 1920, height: 1080, durationS: 900 })).toBeNull();
    expect(mediaProblem("youtube_shorts", f)).toBeNull();
    expect(mediaProblem("youtube_shorts", { ...f, durationS: 181 })).toMatch(/3 minutes/);
    expect(mediaProblem("youtube_shorts", { ...f, width: 1920, height: 1080 })).toMatch(/wide/);
    expect(textProblem("youtube", { title: "a > b" })).toMatch(/</);
    expect(textProblem("linkedin", { text: "a > b" })).toBeNull();
  });
});

describe("Instagram's people reached", () => {
  const days = [1202, 151, 0, undefined, 0, 2612, 439, 871];
  it("counts only the days Instagram's answer covers", () => {
    expect(coveredDays(days, 3922)).toBe(3);
    // Today's views moved a little between the two questions.
    expect(coveredDays(days, 3925)).toBe(3);
    expect(coveredDays(days, 871)).toBe(1);
  });
  it("takes the whole stretch when nothing is left out, or nothing is known", () => {
    expect(coveredDays(days, 5275)).toBe(8);
    expect(coveredDays(days, 5270)).toBe(8);
    expect(coveredDays(days, undefined)).toBe(8);
    expect(coveredDays([0, 0, undefined], 0)).toBe(3);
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
