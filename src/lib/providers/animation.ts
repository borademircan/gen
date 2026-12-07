import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { renderAnimation } from "@/lib/animation/render";
import { makeVoiceOver, mixVoiceOver, voiceOverBrief } from "@/lib/animation/voice";
import { runClaude } from "@/lib/claude-cli";
import type { ModelProvider, ProviderResult, VideoInputs } from "./types";

// Animation: Claude writes an animated HTML page from the prompt (through Claude Code and your Claude
// plan, so there's no per-request charge), and the worker records it to MP4 in a headless browser
// (lib/animation). Like Read image, it runs inside the worker: a restart loses jobs in progress.

const SIZES: Record<string, Record<string, [number, number]>> = {
  "720p": { "16:9": [1280, 720], "9:16": [720, 1280], "1:1": [720, 720] },
  "1080p": { "16:9": [1920, 1080], "9:16": [1080, 1920], "1:1": [1080, 1080] },
};

function system(width: number, height: number, seconds: number) {
  return [
    "You write a single self-contained HTML file for an animated video. It is recorded frame by frame in a headless browser.",
    `The page is exactly ${width}x${height} px: body margin 0, overflow hidden. The video is ${seconds} seconds long; after the last motion, hold the final frame.`,
    "Animate ONLY with CSS @keyframes and transitions, element.animate(), requestAnimationFrame, setTimeout/setInterval, performance.now() or Date.now(). Everything must follow the time since page load, so the same moment always looks the same.",
    "No <video>, <audio>, <iframe>, web workers, Math.random() without a fixed seed, or anything loaded from a URL: no external fonts, images, scripts or stylesheets (the page has no network). Inline SVG and CSS gradients are fine. Use system fonts.",
    // The server draws without a graphics card: one blur(90px) layer took a frame from 0.1 s to 2.3 s.
    "It is rendered in software, without a graphics card, so never use CSS filter: blur(), backdrop-filter, SVG blur filters (feGaussianBlur) or box-shadow/text-shadow with a blur over 20px. Make glows, haze and soft light with radial-gradient() backgrounds that fade to transparent instead.",
    "Make it look professionally designed: clear hierarchy, good typography, considered colour, smooth easing, and pacing that fills the whole length.",
    "Reply with the HTML only, starting with <!doctype html>. No explanation and no code fence.",
  ].join("\n");
}

/** The HTML document in Claude's reply (it may wrap it in a code fence despite being asked not to). */
function extractHtml(text: string): string | null {
  const start = text.search(/<!doctype html|<html/i);
  if (start < 0) return null;
  const end = text.toLowerCase().lastIndexOf("</html>");
  return end > start ? text.slice(start, end + 7) : text.slice(start);
}

type Made = { video: Buffer; width: number; height: number; seconds: number; costMicros?: number };
const jobs = new Map<string, { done: false } | ({ done: true } & Made) | { done: true; error: string }>();

async function make(i: VideoInputs, signal: AbortSignal): Promise<Made> {
  const stopIfCancelled = () => {
    if (signal.aborted) throw new Error("Cancelled");
  };
  const [width, height] = SIZES[i.resolution ?? "720p"]?.[i.ratio ?? "16:9"] ?? [1280, 720];
  // With sound on, the voice-over and music are made first, so the animation can be timed to what is said.
  // Jobs from before the two switches only have generateAudio, which meant both.
  const parts = { voice: i.voiceOver ?? i.generateAudio, music: i.music ?? i.generateAudio };
  const vo = i.generateAudio && (parts.voice || parts.music) ? await makeVoiceOver(i.prompt, i.duration, {
          script: i.voiceScript,
          parts,
          voiceModelId: i.voiceModelId,
          voice: i.voice,
          voiceAssetId: i.voiceAssetId,
          musicAssetId: i.musicAssetId,
        }) : null;
  const systemPrompt = [system(width, height, i.duration), vo?.lines.length ? voiceOverBrief(vo.lines) : ""].filter(Boolean).join("\n\n");
  const { text } = await runClaude({ prompt: i.prompt, systemPrompt, maxTurns: 1, effort: "medium" });
  stopIfCancelled();
  const html = extractHtml(text);
  if (!html) throw new Error("Claude didn't write an HTML page. Try again or reword the prompt.");
  let video = await renderAnimation({ html, width, height, durationS: i.duration, signal });
  stopIfCancelled();
  if (vo) video = await mixVoiceOver(video, vo.lines, vo.music, i.duration);
  return { video, width, height, seconds: i.duration, costMicros: vo?.costMicros };
}

export const animationProvider: ModelProvider = {
  name: "Animation",
  // Needs Claude Code's sign-in, Chromium and ffmpeg; a missing one fails the job with its message.
  configured: () => true,

  async submit(_model, inputs) {
    const jobId = randomUUID();
    jobs.set(jobId, { done: false });
    // Cancelling marks the job failed in the database; this notices it and stops the browsers.
    const abort = new AbortController();
    const watch = setInterval(() => {
      db()
        .select({ status: schema.generations.status })
        .from(schema.generations)
        .where(eq(schema.generations.providerJobId, jobId))
        .then(([g]) => g?.status === "failed" && abort.abort())
        .catch(() => {});
    }, 3000);
    make(inputs as VideoInputs, abort.signal)
      .then((r) => jobs.set(jobId, { done: true, ...r }))
      .catch((e: unknown) => jobs.set(jobId, { done: true, error: e instanceof Error ? e.message : String(e) }))
      .finally(() => clearInterval(watch));
    return { jobId };
  },

  async check(_model, jobId) {
    const r = jobs.get(jobId);
    if (!r) return { state: "failed", error: "The worker restarted while the animation was being made. Run it again." };
    if (!r.done) return { state: "pending" };
    if ("error" in r) {
      jobs.delete(jobId);
      return { state: "failed", error: r.error };
    }
    return { state: "done" };
  },

  async result(_model, jobId): Promise<ProviderResult> {
    const r = jobs.get(jobId);
    jobs.delete(jobId);
    if (!r?.done || !("video" in r)) throw new Error("The animation is no longer available. Run it again.");
    return {
      outputs: [{ data: r.video, contentType: "video/mp4", width: r.width, height: r.height, durationS: r.seconds }],
      costMicros: r.costMicros,
    };
  },
};
