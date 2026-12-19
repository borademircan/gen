import { describe, expect, it } from "vitest";
import { episodeText } from "./episode-text";

const episode = {
  number: 3,
  title: "Teams that ship",
  mainIdea: "Small teams move faster.",
  script: "Line one.\nLine two.",
  status: "ready",
  publishOn: "2026-12-24",
  publishedUrl: "",
  platforms: ["youtube", "instagram"],
  captions: { instagram: { caption: "Ship it #teams" }, youtube: { tags: "teams, shipping", title: "Teams that ship" } },
};

describe("episodeText", () => {
  it("writes the details, text and captions in the platforms' order", () => {
    const md = episodeText(episode, "AI Series", []);
    expect(md).toContain("# Ep 3: Teams that ship");
    expect(md).toContain("- **Series:** AI Series");
    expect(md).toContain("- **Publish on:** 2026-12-24");
    expect(md).not.toContain("Published at");
    expect(md).toContain("## Script\n\nLine one.\nLine two.");
    // YouTube before Instagram (the episode's order); a platform's fields in its own order.
    expect(md.indexOf("### YouTube")).toBeLessThan(md.indexOf("### Instagram"));
    expect(md.indexOf("**Title**")).toBeLessThan(md.indexOf("**Tags**"));
    expect(md).toContain("**Caption**\n\nShip it #teams");
  });

  it("lists the files, and says why an item has none", () => {
    const md = episodeText(episode, "AI Series", [
      { role: "Video", label: "Final cut", paths: ["Video/Final cut-1a2b3c4d.mp4"] },
      { role: "Thumbnail", label: "Cover", paths: [], missing: "not exported yet" },
    ]);
    expect(md).toContain("- Video: Final cut → `Video/Final cut-1a2b3c4d.mp4`");
    expect(md).toContain("- Thumbnail: Cover (not exported yet)");
  });
});
