// An animation's editable source: the HTML page Claude wrote, the scenes it declares, and the sound
// (voice lines and music) mixed into the video. Kept with each animation so it can be edited later
// without paying for the voice or music again. Pure helpers: safe to import from pages.

export type Scene = { title: string; start: number; end: number };

/** Models whose videos keep their page and can be edited scene by scene: Animation and 3D video. */
export const EDITABLE_ANIMATION_MODELS = ["html-animation", "three-video"];

/** Stored next to the video as sound.json; the audio files sit beside it. */
export type SoundSpec = {
  lines: { text: string; start: number; end: number; file: string; contentType: string }[];
  music: { file: string; contentType: string } | null;
};

/** What the page must contain so the editor can offer its scenes. */
export function scenesInstruction(seconds: number): string {
  return [
    "Plan the video as a few clear scenes (usually one per idea or voice-over line, each at least 2 seconds).",
    `Put the plan in the <head> as <script type="application/json" id="gen-scenes">[{"title":"Short name","start":0,"end":4.5}, …]</script>, covering 0 to ${seconds} seconds in order with no gaps.`,
    'Give each scene\'s outermost element data-scene="N" (N = its index from 0), so a scene can be found and changed later.',
  ].join("\n");
}

/** The scenes a page declares, cleaned up; evenly split parts when it declares none. */
export function parseScenes(html: string, seconds: number): Scene[] {
  const m = html.match(/<script[^>]*id=["']gen-scenes["'][^>]*>([\s\S]*?)<\/script>/i);
  let raw: unknown = null;
  try {
    raw = m ? JSON.parse(m[1]) : null;
  } catch {
    raw = null;
  }
  const scenes = (Array.isArray(raw) ? raw : [])
    .map((s: { title?: unknown; start?: unknown; end?: unknown }) => ({
      title: typeof s?.title === "string" && s.title.trim() ? s.title.trim().slice(0, 80) : "Scene",
      start: Math.max(0, Math.min(seconds, Number(s?.start))),
      end: Math.max(0, Math.min(seconds, Number(s?.end))),
    }))
    .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start)
    .sort((a, b) => a.start - b.start);
  if (scenes.length) return scenes;
  const parts = Math.max(1, Math.ceil(seconds / 10));
  return Array.from({ length: parts }, (_, i) => ({
    title: `Part ${i + 1}`,
    start: Math.round(((i * seconds) / parts) * 10) / 10,
    end: Math.round((((i + 1) * seconds) / parts) * 10) / 10,
  }));
}

/** How Claude is asked to change a page: small find/replace blocks instead of the whole file. */
export const EDIT_FORMAT = [
  "Reply ONLY with one or more edit blocks in exactly this form, nothing else:",
  "<<<<<<< FIND",
  "(exact text copied from the current page, long enough to occur only once)",
  "=======",
  "(the text to put in its place)",
  ">>>>>>> REPLACE",
].join("\n");

/** Applies Claude's find/replace blocks to the page. Throws when a block doesn't match exactly once. */
export function applyEdits(html: string, reply: string): string {
  const blocks = [...reply.matchAll(/<<<<<<< FIND\r?\n([\s\S]*?)\r?\n=======\r?\n([\s\S]*?)\r?\n?>>>>>>> REPLACE/g)];
  if (!blocks.length) throw new Error("Claude didn't send any changes. Try again or describe the change differently.");
  let out = html;
  for (const [, find, replace] of blocks) {
    const at = out.indexOf(find);
    if (at < 0 || out.indexOf(find, at + 1) >= 0) {
      throw new Error("One of Claude's changes didn't match the page exactly. Try again.");
    }
    out = out.slice(0, at) + replace + out.slice(at + find.length);
  }
  return out;
}

/** The HTML document in Claude's reply (it may wrap it in a code fence despite being asked not to). */
export function extractHtml(text: string): string | null {
  const start = text.search(/<!doctype html|<html/i);
  if (start < 0) return null;
  const end = text.toLowerCase().lastIndexOf("</html>");
  return end > start ? text.slice(start, end + 7) : text.slice(start);
}
