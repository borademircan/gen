import { readFile } from "node:fs/promises";
import { crc32, deflateSync } from "node:zlib";
import path from "node:path";
import { env } from "@/lib/env";
import { IMAGE_SIZES, type ImageSize } from "@/lib/pricing";
import { estimateSpeechSeconds, silentWav } from "@/lib/audio";
import type { ImageInputs, ModelProvider, TtsInputs, VideoInputs } from "./types";

// Dev-only provider: no API key, no spend. Finishes ~3s after submit.
// A prompt containing the word "fail" makes the job fail, for testing error paths.
const DELAY_MS = 3000; // simulated generation time
// A 3-second 640×360 test-pattern clip with a tone, made with ffmpeg's testsrc2.
const MOCK_VIDEO = path.join(process.cwd(), "src/lib/providers/fixtures/mock-video.mp4");

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

/**
 * A real PNG (diagonal gradient between two colours), so mock images pass the same checks as
 * real model output: real image models return PNG, JPEG or WebP, never SVG.
 */
function gradientPng(w: number, h: number, from: [number, number, number], to: [number, number, number]): Buffer {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1); // each row starts with filter byte 0 (none)
    for (let x = 0; x < w; x++) {
      const t = (x / w + y / h) / 2;
      for (let c = 0; c < 3; c++) raw[row + 1 + x * 3 + c] = Math.round(from[c] + (to[c] - from[c]) * t);
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export const mockProvider: ModelProvider = {
  name: "mock",
  configured: () => env().ENABLE_MOCK_PROVIDER,

  async submit(_model, inputs) {
    const prompt = String(inputs.prompt ?? inputs.text ?? inputs.script ?? "");
    const flag = /\bfail\b/i.test(prompt) ? "f" : "s";
    return { jobId: `mock-${flag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` };
  },

  async check(_model, jobId) {
    const [, flag, ts] = jobId.split("-");
    if (Date.now() - Number(ts) < DELAY_MS) return { state: "pending" };
    return flag === "f" ? { state: "failed", error: "Mock provider: simulated failure" } : { state: "done" };
  },

  async result(model, _jobId, inputs) {
    if (model.kind === "tts") {
      const t = inputs as TtsInputs;
      return { outputs: [{ data: silentWav(estimateSpeechSeconds(t.text, t.speed ?? 1)), contentType: "audio/wav" }] };
    }
    if (model.kind === "lipsync") {
      return { outputs: [{ data: await readFile(MOCK_VIDEO), contentType: "video/mp4", width: 640, height: 360 }] };
    }
    if (model.kind === "train") {
      // Not real weights: just bytes to exercise storage and the "trained" state.
      return { outputs: [{ data: Buffer.from(`mock lora weights ${Date.now()}`), contentType: "application/octet-stream" }] };
    }
    if (model.kind === "video") {
      const v = inputs as VideoInputs;
      return {
        outputs: [{ data: await readFile(MOCK_VIDEO), contentType: "video/mp4", width: 640, height: 360, durationS: v.duration }],
      };
    }

    const { prompt, imageSize, numImages } = inputs as ImageInputs;
    const [w, h] = IMAGE_SIZES[(imageSize as ImageSize) ?? "square"] ?? IMAGE_SIZES.square;
    const outputs = Array.from({ length: numImages }, (_, i) => {
      // The colour follows the prompt and image number, so different results look different.
      const hue = (prompt.length * 37 + i * 90) % 360;
      const data = gradientPng(w, h, hslToRgb(hue, 0.7, 0.45), hslToRgb((hue + 60) % 360, 0.7, 0.25));
      return { data, contentType: "image/png", width: w, height: h };
    });
    return { outputs };
  },
};
