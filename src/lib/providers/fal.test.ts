import { describe, expect, it } from "vitest";
import type { Model } from "@/db/schema";
import { toFalInput } from "./fal";

const lora = { url: "https://example.com/360.safetensors", scale: 1, trigger: "equirectangular 360 degree panorama" };
const panorama = { id: "flux-360-panorama", endpoint: "fal-ai/flux-lora", capabilities: { imageSizes: ["panorama_2_1"], builtInLora: lora } } as unknown as Model;

describe("toFalInput: 360° panorama model", () => {
  it("adds the built-in LoRA, leads with its trigger and sends 2:1 as width and height", () => {
    const body = toFalInput(panorama, { prompt: "a mountain temple at sunrise", imageSize: "panorama_2_1", numImages: 1 }) as Record<string, unknown>;
    expect(body.loras).toEqual([{ path: lora.url, scale: 1 }]);
    expect(body.prompt).toBe("equirectangular 360 degree panorama, a mountain temple at sunrise");
    expect(body.image_size).toEqual({ width: 1536, height: 768 });
  });

  it("doesn't repeat the trigger when the prompt has it", () => {
    const body = toFalInput(panorama, { prompt: "Equirectangular 360 degree panorama of a beach", imageSize: "panorama_2_1", numImages: 1 }) as Record<string, unknown>;
    expect(body.prompt).toBe("Equirectangular 360 degree panorama of a beach");
  });

  it("still sends fal presets by name", () => {
    const flux = { id: "flux-lora", endpoint: "fal-ai/flux-lora", capabilities: {} } as unknown as Model;
    const body = toFalInput(flux, { prompt: "x", imageSize: "landscape_16_9", numImages: 1, loraUrl: "https://example.com/c.safetensors" }) as Record<string, unknown>;
    expect(body.image_size).toBe("landscape_16_9");
  });
});
