import { unzipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";

// Storage and the database are not touched: readObject returns the key's own bytes, or fails for "missing/…".
vi.mock("@/lib/storage", () => ({
  readObject: async (key: string) => {
    if (key.startsWith("missing/")) throw new Error("gone");
    return Buffer.from(`bytes of ${key}`);
  },
}));
vi.mock("@/db", () => ({ db: () => ({}), schema: {} }));
vi.mock("@/lib/generations", () => ({ InputError: class extends Error {} }));

const { fileName, safeName, zipStream } = await import("./downloads");

async function unzip(stream: ReadableStream<Uint8Array>) {
  const buf = new Uint8Array(await new Response(stream).arrayBuffer());
  return Object.fromEntries(Object.entries(unzipSync(buf)).map(([k, v]) => [k, new TextDecoder().decode(v)]));
}

describe("download names", () => {
  it("makes names safe on every system", () => {
    expect(safeName('Ep 2: "Teams" / A|B?')).toBe("Ep 2 Teams A B");
    expect(safeName("...hidden")).toBe("hidden");
    expect(safeName("   ", "project")).toBe("project");
  });

  it("names files by prompt and id, numbering an item's several files", () => {
    expect(fileName("A fox in snow", "6969df9b-103e-448b", 0, 1, "gen/x/0.png")).toBe("A fox in snow-6969df9b.png");
    expect(fileName("", "6969df9b-103e-448b", 1, 3, "gen/x/1.MP4")).toBe("item-6969df9b-2.mp4");
  });
});

describe("zipStream", () => {
  it("keeps the folder structure and each file's bytes", async () => {
    const files = await unzip(
      zipStream([
        { path: "AI Series/top.png", key: "k/top.png" },
        { path: "AI Series/Stills/a.png", key: "k/a.png" },
      ]),
    );
    expect(files).toEqual({ "AI Series/top.png": "bytes of k/top.png", "AI Series/Stills/a.png": "bytes of k/a.png" });
  });

  it("writes text entries as they are", async () => {
    const files = await unzip(zipStream([{ path: "Ep 1/Ep 1.md", text: "# Ep 1\n" }, { path: "Ep 1/Video/a.mp4", key: "k/a.mp4" }]));
    expect(files).toEqual({ "Ep 1/Ep 1.md": "# Ep 1\n", "Ep 1/Video/a.mp4": "bytes of k/a.mp4" });
  });

  it("notes a missing file instead of failing the download", async () => {
    const files = await unzip(zipStream([{ path: "P/gone.mp4", key: "missing/gone.mp4" }, { path: "P/ok.png", key: "k/ok.png" }]));
    expect(Object.keys(files).sort()).toEqual(["P/gone.mp4.missing.txt", "P/ok.png"]);
  });
});
