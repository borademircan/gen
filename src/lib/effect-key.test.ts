import { describe, expect, it } from "vitest";
import { effectCredit, effectFromKey, effectKey, type EffectInfo } from "./effect-key";

const slam: EffectInfo = { id: "00000000-0000-4000-8000-000000000001", title: "Door slam", creator: "some_one", license: "by", version: "4.0" };

describe("sound effect file names", () => {
  it("keep the title, creator and licence", () => {
    // Underscores stand for spaces, so a creator's own underscores survive and a title's spaces come back.
    expect(effectFromKey(effectKey(slam))).toEqual(slam);
  });

  it("stay one safe path whatever the title says", () => {
    const key = effectKey({ ...slam, title: "../a~b/ç?.wav", creator: "x/~y" });
    expect(key.split("/")).toHaveLength(2);
    expect(effectFromKey(key)).toMatchObject({ id: slam.id, license: "by" });
  });

  it("aren't mistaken for other files", () => {
    expect(effectFromKey("stock/photo-12.jpg")).toBeNull();
  });

  it("ask for a credit only when the licence does", () => {
    expect(effectCredit(slam)).toBe(`“Door slam” by some_one, CC BY 4.0, https://openverse.org/audio/${slam.id}`);
    expect(effectCredit({ ...slam, license: "cc0", version: "1.0" })).toBeNull();
  });
});
