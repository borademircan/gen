import { afterEach, describe, expect, it, vi } from "vitest";
import { createPost, MAX_DOCUMENT_BYTES, uploadDocument } from "./linkedin";
import { IG_CAROUSEL_MAX, igCarouselProblem } from "./media";

// LinkedIn's and Instagram's answers are mocked: nothing is uploaded or posted.
afterEach(() => vi.unstubAllGlobals());

describe("Instagram carousels", () => {
  it("take up to 20 files (the content publishing docs' limit)", () => {
    expect(IG_CAROUSEL_MAX).toBe(20);
    expect(igCarouselProblem(20)).toBeNull();
    expect(igCarouselProblem(21)).toMatch(/up to 20 files/);
  });
});

describe("LinkedIn documents (a carousel as a PDF)", () => {
  type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };
  function linkedin() {
    const calls: Call[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit = {}) => {
        const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
        calls.push({ url, method: init.method ?? "GET", headers, body: typeof init.body === "string" ? JSON.parse(init.body) : init.body });
        if (url.includes("documents?action=initializeUpload")) return Response.json({ value: { uploadUrl: "https://www.linkedin.com/dms-uploads/abc", document: "urn:li:document:D1" } });
        if (url.startsWith("https://www.linkedin.com/dms-uploads/")) return new Response(null, { status: 201 });
        if (url.endsWith("/rest/posts")) return new Response(null, { status: 201, headers: { "x-restli-id": "urn:li:share:9" } });
        return new Response("{}", { status: 404 });
      }),
    );
    return calls;
  }

  it("uploads the PDF as the person (the caller is the owner), then posts it with its title", async () => {
    const calls = linkedin();
    const urn = await uploadDocument({ token: "t" }, "me1", Buffer.from("%PDF-1.7 pages"));
    expect(urn).toBe("urn:li:document:D1");
    expect(calls[0]).toMatchObject({ method: "POST", body: { initializeUploadRequest: { owner: "urn:li:person:me1" } } });
    expect(calls[0].headers["linkedin-version"]).toMatch(/^20\d{4}$/);
    expect(calls[0].headers["x-restli-protocol-version"]).toBe("2.0.0");
    expect(calls[1]).toMatchObject({ method: "PUT", url: "https://www.linkedin.com/dms-uploads/abc" });
    expect(await createPost({ token: "t" }, "me1", "Five tips", urn, "Five tips for better sleep")).toBe("urn:li:share:9");
    expect(calls[2].body).toMatchObject({ author: "urn:li:person:me1", content: { media: { id: "urn:li:document:D1", title: "Five tips for better sleep" } }, lifecycleState: "PUBLISHED" });
  });
  it("refuses a PDF over LinkedIn's 100 MB before uploading anything", async () => {
    const calls = linkedin();
    await expect(uploadDocument({ token: "t" }, "me1", Buffer.alloc(MAX_DOCUMENT_BYTES + 1))).rejects.toThrow(/up to 100 MB/);
    expect(calls).toHaveLength(0);
  });
  it("won't upload to an address that isn't LinkedIn's", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ value: { uploadUrl: "https://evil.example/upload", document: "urn:li:document:X" } })));
    await expect(uploadDocument({ token: "t" }, "me1", Buffer.from("%PDF"))).rejects.toThrow(/isn't on linkedin.com/);
  });
});

describe("LinkedIn post numbers (memberCreatorPostAnalytics)", () => {
  // Imported here so the mocked fetch above is the one these use.
  const load = () => import("./linkedin");
  it("asks for the analytics permission only when the app is set up for it", async () => {
    const { linkedinLogin } = await load();
    const scope = (configId?: string) => new URL(linkedinLogin({ id: "a", secret: "s", configId }, "https://x/cb", "st")).searchParams.get("scope");
    expect(scope()).toBe("openid profile w_member_social");
    expect(scope("analytics")).toBe("openid profile w_member_social r_member_postAnalytics");
  });
  it("names the post as LinkedIn's Rest.li wants it", async () => {
    const { analyticsEntity } = await load();
    expect(analyticsEntity("urn:li:share:7325786486870552578")).toBe("(share:urn%3Ali%3Ashare%3A7325786486870552578)");
    expect(analyticsEntity("urn:li:ugcPost:6443156446455693312")).toBe("(ugc:urn%3Ali%3AugcPost%3A6443156446455693312)");
    expect(analyticsEntity("urn:li:document:D1")).toBeNull();
  });
  it("one call per number; a refused one stays missing, the rest are kept", async () => {
    const { linkedinPostNumbers } = await load();
    const asked: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const u = new URL(url);
        const q = u.searchParams.get("queryType")!;
        asked.push(q);
        expect(u.pathname).toBe("/rest/memberCreatorPostAnalytics");
        expect(url).toContain("entity=(share:urn%3Ali%3Ashare%3A1)");
        expect(u.searchParams.get("aggregation")).toBe("TOTAL");
        if (q === "LINK_CLICKS") return Response.json({ message: "Unsupported query type" }, { status: 400 });
        // An older version's object form of metricType is read too.
        if (q === "COMMENT") return Response.json({ elements: [{ count: 4, metricType: { "com.linkedin.adsexternalapi.memberanalytics.v1.CreatorPostAnalyticsMetricTypeV1": "COMMENT" } }] });
        if (q === "POST_SEND") return Response.json({ elements: [] });
        return Response.json({ elements: [{ count: q === "IMPRESSION" ? 900 : 12, metricType: q }] });
      }),
    );
    const got = await linkedinPostNumbers({ token: "t" }, "urn:li:share:1");
    expect(asked).toEqual(["IMPRESSION", "MEMBERS_REACHED", "REACTION", "COMMENT", "RESHARE", "POST_SAVE", "POST_SEND", "LINK_CLICKS"]);
    expect(got).toEqual({ views: 900, reached: 12, likes: 12, comments: 4, shares: 12, saves: 12, sends: undefined, linkClicks: undefined });
  });
  it("says so when the app hasn't got the permission at all", async () => {
    const { linkedinPostNumbers, NoAnalytics } = await load();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ message: "Not enough permissions to access: memberCreatorPostAnalytics" }, { status: 403 })));
    await expect(linkedinPostNumbers({ token: "t" }, "urn:li:share:1")).rejects.toBeInstanceOf(NoAnalytics);
  });
});
