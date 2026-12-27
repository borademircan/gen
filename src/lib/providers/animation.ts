import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { renderAnimation } from "@/lib/animation/render";
import { applyEdits, EDIT_FORMAT, extractHtml, parseScenes, scenesInstruction, type SoundSpec } from "@/lib/animation/source";
import { makeVoiceOver, mixVoiceOver, voiceOverBrief, type Music, type VoiceLine } from "@/lib/animation/voice";
import { runClaude } from "@/lib/claude-cli";
import { editRules, videoSystem, withThreeImports } from "@/lib/three/page";
import { extForContentType, readObject } from "@/lib/storage";
import type { ModelProvider, ProviderResult, VideoInputs } from "./types";

// Animation: Claude writes an animated HTML page from the prompt (through Claude Code and your Claude
// plan, so there's no per-request charge), and the worker records it to MP4 in a headless browser
// (lib/animation). Like Read image, it runs inside the worker: a restart loses jobs in progress.
// 3D video (endpoint "claude+three") is the same with a three.js page, recorded with WebGL on; it can
// also record a 3D page someone already made (inputs.threePageId) instead of writing a new one.

const SIZES: Record<string, Record<string, [number, number]>> = {
  "720p": { "16:9": [1280, 720], "9:16": [720, 1280], "1:1": [720, 720], "4:5": [720, 900] },
  "1080p": { "16:9": [1920, 1080], "9:16": [1080, 1920], "1:1": [1080, 1080], "4:5": [1080, 1350] },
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

type SourceFile = { name: string; data: Buffer; contentType: string };
type Made = { video: Buffer; width: number; height: number; seconds: number; costMicros?: number; files: SourceFile[]; meta: Record<string, unknown> };

/** The page and sound as files to keep with the job, so it can be edited later. */
function sourceFiles(html: string, lines: VoiceLine[], music: Music | null): SourceFile[] {
  const files: SourceFile[] = [{ name: "index.html", data: Buffer.from(html), contentType: "text/html" }];
  if (!lines.length && !music) return files;
  const spec: SoundSpec = { lines: [], music: null };
  for (const [n, l] of lines.entries()) {
    const name = `voice-${n}.${extForContentType(l.contentType)}`;
    files.push({ name, data: l.audio, contentType: l.contentType });
    spec.lines.push({ text: l.text, start: l.start, end: l.end, file: name, contentType: l.contentType });
  }
  if (music) {
    const name = `music.${extForContentType(music.contentType)}`;
    files.push({ name, data: music.audio, contentType: music.contentType });
    spec.music = { file: name, contentType: music.contentType };
  }
  files.push({ name: "sound.json", data: Buffer.from(JSON.stringify(spec)), contentType: "application/json" });
  return files;
}

/** The kept source of an earlier animation: its page and, if it had sound, the voice lines and music. */
async function loadSource(genId: string): Promise<{ html: string; lines: VoiceLine[]; music: Music | null }> {
  const [g] = await db().select({ inputs: schema.generations.inputs }).from(schema.generations).where(eq(schema.generations.id, genId));
  const keys = (g?.inputs.sourceFiles as string[] | undefined) ?? [];
  const page = keys.find((k) => k.endsWith("/index.html"));
  if (!page) throw new Error("This video was made before editing existed, so its page wasn't kept. Make a new one to edit it.");
  const dir = page.slice(0, -"index.html".length);
  const html = (await readObject(page)).toString("utf8");
  const soundKey = keys.find((k) => k.endsWith("/sound.json"));
  if (!soundKey) return { html, lines: [], music: null };
  const spec = JSON.parse((await readObject(soundKey)).toString("utf8")) as SoundSpec;
  const lines = await Promise.all(
    spec.lines.map(async (l) => ({ text: l.text, start: l.start, end: l.end, audio: await readObject(dir + l.file), contentType: l.contentType })),
  );
  const music = spec.music ? { audio: await readObject(dir + spec.music.file), contentType: spec.music.contentType } : null;
  return { html, lines, music };
}

/** A 3D video model (three.js) rather than the 2D Animation one. */
const isThree = (model: { endpoint: string }) => model.endpoint === "claude+three";

/** Records a page: a three.js one gets its import map and WebGL. */
function record(html: string, three: boolean, o: { width: number; height: number; durationS: number; signal: AbortSignal }) {
  return renderAnimation({ ...o, html: three ? withThreeImports(html) : html, webgl: three });
}

/** The 3D page a video is made from (its owner was checked when the job was made: lib/three/pages). */
async function loadThreePage(pageId: string): Promise<string> {
  const [p] = await db().select({ html: schema.threePages.html }).from(schema.threePages).where(eq(schema.threePages.id, pageId));
  if (!p?.html) throw new Error("The 3D page this video records is gone or isn't finished.");
  return p.html;
}

function editSystem(seconds: number, three: boolean) {
  if (three) {
    return [editRules("video"), `The video is ${seconds} seconds long. Keep the gen-scenes script accurate if timings change.`, EDIT_FORMAT].join("\n");
  }
  return [
    `You change an existing animated video. It is a single self-contained HTML page, ${seconds} seconds long, recorded frame by frame in a headless browser.`,
    "Make only the change asked for. Keep everything else exactly as it is: other scenes, timings, the voice-over timing, colours and fonts unless the change is about them.",
    "The same rules still hold: animate only from time since page load, no network, no Math.random() without a fixed seed, and no CSS blur filters, backdrop-filter or SVG blur (it is rendered in software). Keep the gen-scenes script accurate if timings change.",
    EDIT_FORMAT,
  ].join("\n");
}

async function makeEdit(i: VideoInputs, signal: AbortSignal, three: boolean): Promise<Made> {
  const [width, height] = SIZES[i.resolution ?? "720p"]?.[i.ratio ?? "16:9"] ?? [1280, 720];
  const src = await loadSource(i.editOf!);
  const where = i.editScene
    ? `Change only the scene "${i.editScene.title}" (${i.editScene.start}–${i.editScene.end} s).`
    : "The change may apply to the whole video.";
  const prompt = [`Change: ${i.prompt}`, where, src.lines.length ? voiceOverBrief(src.lines) : "", "Current page:", src.html].filter(Boolean).join("\n\n");
  const { text } = await runClaude({ prompt, systemPrompt: editSystem(i.duration, three), maxTurns: 1, effort: "medium" });
  if (signal.aborted) throw new Error("Cancelled");
  const html = applyEdits(src.html, text);
  let video = await record(html, three, { width, height, durationS: i.duration, signal });
  if (signal.aborted) throw new Error("Cancelled");
  // The original voice and music go back in as they were: nothing is spoken or composed again.
  if (src.lines.length || src.music) video = await mixVoiceOver(video, src.lines, src.music, i.duration);
  return { video, width, height, seconds: i.duration, costMicros: 0, files: sourceFiles(html, src.lines, src.music), meta: { scenes: parseScenes(html, i.duration) } };
}
const jobs = new Map<string, { done: false } | ({ done: true } & Made) | { done: true; error: string }>();

async function make(i: VideoInputs, signal: AbortSignal, three: boolean): Promise<Made> {
  if (i.editOf) return makeEdit(i, signal, three);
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
          musicEngine: i.musicEngine,
        }) : null;
  let html: string | null;
  if (three && i.threePageId) {
    // Recording a 3D page as it is: nothing for Claude to write.
    html = await loadThreePage(i.threePageId);
  } else {
    const systemPrompt = [three ? videoSystem(width, height, i.duration) : system(width, height, i.duration), scenesInstruction(i.duration), vo?.lines.length ? voiceOverBrief(vo.lines) : ""]
      .filter(Boolean)
      .join("\n\n");
    // i.quality: the Fast / Best chosen for this video, if any; otherwise Gen's saved setting.
    const { text } = await runClaude({ prompt: i.prompt, systemPrompt, maxTurns: 1, effort: "medium", quality: i.quality });
    stopIfCancelled();
    html = extractHtml(text);
  }
  if (!html) throw new Error("Claude didn't write an HTML page. Try again or reword the prompt.");
  let video = await record(html, three, { width, height, durationS: i.duration, signal });
  stopIfCancelled();
  if (vo) video = await mixVoiceOver(video, vo.lines, vo.music, i.duration);
  return {
    video,
    width,
    height,
    seconds: i.duration,
    costMicros: vo?.costMicros,
    files: sourceFiles(html, vo?.lines ?? [], vo?.music ?? null),
    // Shown on the finished video, so a missing soundtrack part isn't a silent surprise.
    meta: { scenes: parseScenes(html, i.duration), ...(vo?.musicError ? { soundWarning: `No music was added: ${vo.musicError}.` } : {}) },
  };
}

export const animationProvider: ModelProvider = {
  name: "Animation",
  // Needs Claude Code's sign-in, Chromium and ffmpeg; a missing one fails the job with its message.
  configured: () => true,

  async submit(model, inputs) {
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
    make(inputs as VideoInputs, abort.signal, isThree(model))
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
      files: r.files,
      meta: r.meta,
    };
  },
};
