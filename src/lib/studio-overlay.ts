import { applyEdits, EDIT_FORMAT, extractHtml } from "@/lib/animation/source";
import { runClaude } from "@/lib/claude-cli";
import { InputError } from "@/lib/generations";

// Studio overlays: Claude writes an animated HTML page with a see-through background (titles,
// lower thirds, captions, callouts, simple graphics) to lay over the video, the same way it writes
// Animation pages. It runs through Claude Code on your Claude plan, so there's no charge per overlay.

const RULES = [
  "Animate ONLY with CSS @keyframes and transitions, element.animate(), requestAnimationFrame, setTimeout/setInterval, performance.now() or Date.now(). Everything must follow the time since page load, so the same moment always looks the same.",
  "No <video>, <audio>, <iframe>, <img> with a URL, web workers, Math.random() without a fixed seed, or anything loaded from a URL: no external fonts, images, scripts or stylesheets (the page has no network). Inline SVG and CSS gradients are fine. Use system fonts.",
  "It is rendered in software, without a graphics card, so never use CSS filter: blur(), backdrop-filter, SVG blur filters (feGaussianBlur) or box-shadow/text-shadow with a blur over 20px.",
];

function system(width: number, height: number, seconds: number) {
  return [
    "You write a single self-contained HTML file for an animated OVERLAY: graphics laid over a video (titles, lower thirds, captions, callouts, labels, arrows, simple shapes). It is recorded frame by frame in a headless browser.",
    `The page is exactly ${width}x${height} px: html and body margin 0, overflow hidden, and the page background MUST stay transparent (never set a background on html or body, and no full-frame backgrounds). Only the graphics themselves are drawn; the video shows through everywhere else.`,
    `It plays for ${seconds} seconds from page load: animate in, hold, and animate out so it's gone (or fully faded) by the last 0.3 seconds, unless the request says to stay.`,
    "Keep the graphics inside a safe margin (about 5% of the frame from every edge) and leave most of the frame clear unless asked otherwise. Make text readable over any footage: solid or semi-transparent panels behind it, or a strong outline/short shadow.",
    ...RULES,
    "Make it look professionally designed: clear hierarchy, good typography, considered colour and smooth easing.",
    "Reply with the HTML only, starting with <!doctype html>. No explanation and no code fence.",
  ].join("\n");
}

function editSystem(seconds: number) {
  return [
    `You change an existing animated overlay: a self-contained HTML page with a transparent background, laid over a video and ${seconds} seconds long, recorded frame by frame in a headless browser.`,
    "Make only the change asked for. Keep everything else exactly as it is. The page background must stay transparent.",
    `If its length changed, retime it to fill ${seconds} seconds (in, hold, out).`,
    ...RULES,
    EDIT_FORMAT,
  ].join("\n");
}

/** A new overlay page from a description. */
export async function writeOverlay(o: { prompt: string; width: number; height: number; seconds: number; /** Quicker: low effort, no thinking first (Fast only). */ quick?: boolean }): Promise<string> {
  const prompt = o.prompt.trim();
  if (!prompt) throw new InputError("Describe the overlay: the text or graphic, and how it should move.");
  const { text } = await runClaude({ prompt, systemPrompt: system(o.width, o.height, o.seconds), maxTurns: 1, effort: o.quick ? "low" : "medium", ...(o.quick ? { thinking: false as const } : {}) });
  const html = extractHtml(text);
  if (!html) throw new InputError("Claude didn't write the overlay. Try again or reword it.");
  return html;
}

/** The overlay page with a change made to it (small find/replace edits, not a rewrite). */
export async function changeOverlay(o: { html: string; change: string; seconds: number }): Promise<string> {
  const change = o.change.trim();
  if (!change) throw new InputError("Say what to change in the overlay.");
  const { text } = await runClaude({
    prompt: `Change: ${change}\n\nCurrent page:\n\n${o.html}`,
    systemPrompt: editSystem(o.seconds),
    maxTurns: 1,
    effort: "medium",
  });
  try {
    return applyEdits(o.html, text);
  } catch (e) {
    throw new InputError(e instanceof Error ? e.message : String(e));
  }
}
