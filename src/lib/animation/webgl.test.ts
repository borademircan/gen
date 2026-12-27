import { describe, expect, it } from "vitest";
import { withThreeImports } from "@/lib/three/page";
import { usesWebgl } from "./render";

describe("which pages get the software GPU", () => {
  it("3D pages and pages drawing with WebGL do; plain pages don't", () => {
    expect(usesWebgl(withThreeImports("<!doctype html><html><head></head><body><script type=module>import * as T from 'three'</script></body></html>"))).toBe(true);
    expect(usesWebgl('<canvas></canvas><script>c.getContext("webgl2")</script>')).toBe(true);
    expect(usesWebgl("<!doctype html><h1>Coffee</h1><script>document.title='x'</script>")).toBe(false);
  });
});
