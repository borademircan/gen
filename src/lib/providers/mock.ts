import { readFile } from "node:fs/promises";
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

function escapeXml(s: string) {
  return s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);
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

    const { prompt, imageSize, numImages, characterName, loraUrl } = inputs as ImageInputs;
    const [w, h] = IMAGE_SIZES[(imageSize as ImageSize) ?? "square"] ?? IMAGE_SIZES.square;
    const label = characterName ? `MOCK${loraUrl ? " LoRA" : ""} · ${escapeXml(characterName)}` : "MOCK";
    const outputs = Array.from({ length: numImages }, (_, i) => {
      const hue = (prompt.length * 37 + i * 90) % 360;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},70%,45%)"/><stop offset="1" stop-color="hsl(${(hue + 60) % 360},70%,25%)"/></linearGradient></defs>
<rect width="100%" height="100%" fill="url(#g)"/>
<text x="50%" y="45%" text-anchor="middle" font-family="sans-serif" font-size="${Math.round(w / 22)}" fill="white">${label} ${i + 1}/${numImages}</text>
<text x="50%" y="55%" text-anchor="middle" font-family="sans-serif" font-size="${Math.round(w / 40)}" fill="white" opacity="0.85">${escapeXml(prompt.slice(0, 60))}</text>
</svg>`;
      return { data: Buffer.from(svg), contentType: "image/svg+xml", width: w, height: h };
    });
    return { outputs };
  },
};
