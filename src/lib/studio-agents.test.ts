import { describe, expect, it } from "vitest";
import { orientationOf, parseVideoPlan, pickCandidate } from "./studio-agents";

describe("video team", () => {
  it("reads the director's plan", () => {
    const p = parseVideoPlan('Here: {"name":"Bean to cup","look":"bold","transition":"Wobble","scenes":[{"beat":"hook","d":99,"footage":"video","query":"green coffee beans","text":"It starts green","sound":"whoosh"},{"beat":"no query"},{"beat":"pour","d":3,"footage":"photo","query":"latte art","effect":"Zoom in"}]}');
    expect(p.name).toBe("Bean to cup");
    expect(p.transition).toBe("Crossfade");
    expect(p.scenes).toHaveLength(2);
    expect(p.scenes[0]).toMatchObject({ d: 10, footage: "video", text: "It starts green", sound: "whoosh" });
    expect(p.scenes[1]).toMatchObject({ footage: "photo", effect: "Zoom in", text: "", sound: "" });
    expect(() => parseVideoPlan("nope")).toThrow(/too few/);
  });
  it("picks the clip that fits the shape, the length and the words", () => {
    const items = [
      { id: 1, kind: "video" as const, width: 1920, height: 1080, durationS: 20, alt: "coffee beans roasting" },
      { id: 2, kind: "video" as const, width: 1080, height: 1920, durationS: 2, alt: "city street" },
      { id: 3, kind: "video" as const, width: 1080, height: 1920, durationS: 12, alt: "roasting coffee beans in a drum" },
    ];
    expect(pickCandidate(items, { d: 5, query: "coffee roasting", beat: "the roaster" }, "9:16")?.id).toBe(3);
    expect(pickCandidate(items, { d: 5, query: "coffee roasting", beat: "" }, "16:9")?.id).toBe(1);
    expect(pickCandidate([], { d: 5, query: "x", beat: "" }, "9:16")).toBeNull();
    expect(orientationOf("4:5")).toBe("portrait");
  });
});
