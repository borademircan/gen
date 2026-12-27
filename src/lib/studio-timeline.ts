import { z } from "zod";

// Studio's timeline: the scenes in order, a transition between each pair, and the output size.
// Pure (no server imports): the editor, the API and the renderer all use it.

export const FPS = 30;
export const MIN_SCENE_S = 0.5;
export const MAX_SCENE_S = 60;
export const MAX_SCENES = 100;

/** Transitions offered, and the ffmpeg xfade transition each renders with (null = a plain cut). */
export const TRANSITIONS = [
  { name: "Cut", xfade: null },
  { name: "Crossfade", xfade: "fade" },
  { name: "Fade to black", xfade: "fadeblack" },
  { name: "Fade to white", xfade: "fadewhite" },
  { name: "Slide left", xfade: "slideleft" },
  { name: "Push up", xfade: "slideup" },
  { name: "Wipe left", xfade: "wipeleft" },
  { name: "Circle open", xfade: "circleopen" },
  { name: "Zoom in", xfade: "zoomin" },
  { name: "Dissolve", xfade: "dissolve" },
  { name: "Pixelize", xfade: "pixelize" },
  { name: "Clock wipe", xfade: "radial" },
] as const;
export type TransitionName = (typeof TRANSITIONS)[number]["name"];
const TRANSITION_NAMES = TRANSITIONS.map((t) => t.name) as [TransitionName, ...TransitionName[]];

/** 4:5 is Instagram's tallest feed and carousel shape. */
export const RATIOS = ["16:9", "9:16", "1:1", "4:5"] as const;
export const RESOLUTIONS = ["720p", "1080p"] as const;
const SIZES: Record<(typeof RESOLUTIONS)[number], Record<(typeof RATIOS)[number], [number, number]>> = {
  "720p": { "16:9": [1280, 720], "9:16": [720, 1280], "1:1": [720, 720], "4:5": [720, 900] },
  "1080p": { "16:9": [1920, 1080], "9:16": [1080, 1920], "1:1": [1080, 1080], "4:5": [1080, 1350] },
};

/**
 * The shape to ask a video model for: the project's own when the model makes it, else the closest
 * one it does (a 4:5 project gets 3:4 or 1:1 clips, fitted in with thin bars); null if it takes none.
 */
export function modelRatio(supported: readonly string[] | null | undefined, wanted: string): string | null {
  if (!supported?.length) return null;
  if (supported.includes(wanted)) return wanted;
  const value = (r: string) => {
    const [w, h] = r.split(":").map(Number);
    return w > 0 && h > 0 ? Math.log(w / h) : NaN;
  };
  const target = value(wanted);
  const ranked = supported.filter((r) => Number.isFinite(value(r))).sort((a, b) => Math.abs(value(a) - target) - Math.abs(value(b) - target));
  return ranked[0] ?? supported[0];
}

/** Loudness: 1 is as recorded, 0 silent. The controls go up to 2 (twice as loud); older projects can hold more. */
const MAX_LEVEL = 4;
const level = z.number().min(0).max(MAX_LEVEL);
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Colors are #rrggbb");
const length = z.number().min(MIN_SCENE_S).max(MAX_SCENE_S);
/**
 * Camera moves over a still image. Each goes from one view to another at an even speed across the
 * scene: `z` is the zoom (1 = the whole frame), `x`/`y` where the view sits in the room the zoom
 * leaves (0 = left/top edge, 0.5 = centre, 1 = right/bottom edge).
 */
export const IMAGE_EFFECTS = ["Ken Burns", "Zoom in", "Zoom out", "Pan left", "Pan right", "Pan up", "Pan down"] as const;
export type ImageEffect = (typeof IMAGE_EFFECTS)[number];
type View = { z: number; x: number; y: number };
const EFFECT_PATHS: Record<ImageEffect, [View, View]> = {
  "Ken Burns": [{ z: 1.05, x: 0.2, y: 0.75 }, { z: 1.3, x: 0.7, y: 0.3 }],
  "Zoom in": [{ z: 1, x: 0.5, y: 0.5 }, { z: 1.25, x: 0.5, y: 0.5 }],
  "Zoom out": [{ z: 1.25, x: 0.5, y: 0.5 }, { z: 1, x: 0.5, y: 0.5 }],
  "Pan left": [{ z: 1.2, x: 1, y: 0.5 }, { z: 1.2, x: 0, y: 0.5 }],
  "Pan right": [{ z: 1.2, x: 0, y: 0.5 }, { z: 1.2, x: 1, y: 0.5 }],
  "Pan up": [{ z: 1.2, x: 0.5, y: 1 }, { z: 1.2, x: 0.5, y: 0 }],
  "Pan down": [{ z: 1.2, x: 0.5, y: 0 }, { z: 1.2, x: 0.5, y: 1 }],
};

/**
 * The part of the frame shown at progress p (0 to 1) through the scene, as shares of the frame:
 * its left and top edges and its zoom (it is 1/zoom of the frame wide and high).
 */
export function effectView(effect: ImageEffect, p: number): { left: number; top: number; zoom: number } {
  const [a, b] = EFFECT_PATHS[effect];
  const k = Math.max(0, Math.min(1, p));
  const mix = (u: number, v: number) => u + (v - u) * k;
  const zoom = mix(a.z, b.z);
  return { zoom, left: (1 - 1 / zoom) * mix(a.x, b.x), top: (1 - 1 / zoom) * mix(a.y, b.y) };
}

/**
 * The same view as ffmpeg expressions in `p` (an expression for the progress): the corners for its
 * perspective filter, so the move is sampled below a pixel and doesn't judder.
 */
export function effectCorners(effect: ImageEffect, p: string, W: number, H: number): Record<"x0" | "y0" | "x1" | "y1" | "x2" | "y2" | "x3" | "y3", string> {
  const [a, b] = EFFECT_PATHS[effect];
  const mix = (u: number, v: number) => `(${u}+${v - u}*(${p}))`;
  const z = mix(a.z, b.z);
  const w = `(${W}/${z})`;
  const h = `(${H}/${z})`;
  const l = `((${W}-${w})*${mix(a.x, b.x)})`;
  const t = `((${H}-${h})*${mix(a.y, b.y)})`;
  return { x0: l, y0: t, x1: `(${l}+${w})`, y1: t, x2: l, y2: `(${t}+${h})`, x3: `(${l}+${w})`, y3: `(${t}+${h})` };
}

/**
 * `prompt`: the storyboard's note for the shot (what happens in it), used when it's animated.
 * `levels`: how loud the voice-over and music lanes are while this scene shows (1 when not set).
 */
const base = {
  id: z.string().min(1).max(64),
  name: z.string().max(80),
  d: length,
  prompt: z.string().max(2000).optional(),
  levels: z.object({ voice: level.optional(), music: level.optional() }).optional(),
};

export const sceneSchema = z.discriminatedUnion("type", [
  /** A library video, from `inS` seconds in. If it's shorter than the scene, its last frame holds. `volume`: its own sound. */
  z.object({ ...base, type: z.literal("video"), assetId: z.string().uuid(), inS: z.number().min(0).max(3600), volume: level.optional() }),
  /** `effect`: a slow camera move over the still (Ken Burns, zooms, pans) across the scene's length. */
  z.object({ ...base, type: z.literal("image"), assetId: z.string().uuid(), effect: z.enum(IMAGE_EFFECTS).optional() }),
  z.object({ ...base, type: z.literal("color"), color: hex }),
  z.object({ ...base, type: z.literal("text"), color: hex, textColor: hex, text: z.string().max(200) }),
  /** A clip still being generated (e.g. between two scenes); it becomes a video scene once the job succeeds. */
  // startAssetId: the storyboard image it was animated from, so a failed clip can go back to it.
  z.object({ ...base, type: z.literal("gen"), generationId: z.string().uuid(), startAssetId: z.string().uuid().optional() }),
]);
export type Scene = z.infer<typeof sceneSchema>;

export const MAX_SOUNDS = 50;
export const SOUND_KINDS = ["voice", "music", "effect"] as const;
export type SoundKind = (typeof SOUND_KINDS)[number];

export const MAX_TRACKS = 10;
/** A sound track added to the project, on top of the three every project has (one per kind). */
export const trackSchema = z.object({ id: z.string().min(1).max(64), kind: z.enum(SOUND_KINDS), name: z.string().trim().min(1, "Give the track a name").max(40) });
export type Track = z.infer<typeof trackSchema>;

/**
 * A sound under the scenes: a voice-over, music or a sound effect placed at `start` seconds into the video, playing
 * `d` seconds of its audio from `inS`. A generated voice has only `generationId` until it's made.
 * `trackId`: the added track it's on; without one it's on its kind's own track.
 */
export const soundSchema = z
  .object({
    id: z.string().min(1).max(64),
    kind: z.enum(SOUND_KINDS),
    trackId: z.string().max(64).optional(),
    name: z.string().max(80),
    assetId: z.string().uuid().optional(),
    generationId: z.string().uuid().optional(),
    start: z.number().min(0).max(3600),
    inS: z.number().min(0).max(3600),
    d: z.number().min(0.1).max(3600),
    volume: level,
    fadeIn: z.number().min(0).max(10),
    fadeOut: z.number().min(0).max(10),
  })
  .refine((s) => s.assetId || s.generationId, "A sound needs its audio");
export type Sound = z.infer<typeof soundSchema>;

export const MAX_OVERLAYS = 20;

/**
 * An overlay over the picture: an animated HTML page with a see-through background (titles, lower
 * thirds, captions, callouts) that Claude writes from `prompt`. It plays from `start` for `d`
 * seconds, its own clock starting at 0 there, and is drawn over whatever scenes show then.
 */
export const overlaySchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().max(80),
  prompt: z.string().max(2000),
  html: z.string().min(1).max(150_000),
  start: z.number().min(0).max(3600),
  d: z.number().min(0.5).max(MAX_SCENE_S),
});
export type Overlay = z.infer<typeof overlaySchema>;

export const transitionSchema = z.object({ name: z.enum(TRANSITION_NAMES), d: z.number().min(0).max(2) });
export type Transition = z.infer<typeof transitionSchema>;

/** A scene with an older project's whole-video levels worked into its own, so it sounds the same. */
function withMix(s: Scene, mix: { video: number; voice: number; music: number }): Scene {
  const times = (own: number | undefined, lane: number) => Math.min(MAX_LEVEL, Math.round((own ?? 1) * lane * 1000) / 1000);
  const levels = mix.voice === 1 && mix.music === 1 ? s.levels : { voice: times(s.levels?.voice, mix.voice), music: times(s.levels?.music, mix.music) };
  return { ...s, ...(levels ? { levels } : {}), ...(s.type === "video" && mix.video !== 1 ? { volume: times(s.volume, mix.video) } : {}) };
}

export const timelineSchema = z
  .object({
    ratio: z.enum(RATIOS),
    resolution: z.enum(RESOLUTIONS),
    scenes: z.array(sceneSchema).max(MAX_SCENES, `A video can have at most ${MAX_SCENES} scenes`),
    transitions: z.array(transitionSchema),
    sounds: z.array(soundSchema).max(MAX_SOUNDS, `A video can have at most ${MAX_SOUNDS} sounds`).default([]),
    tracks: z.array(trackSchema).max(MAX_TRACKS, `A video can have at most ${MAX_TRACKS} added sound tracks`).default([]),
    overlays: z.array(overlaySchema).max(MAX_OVERLAYS, `A video can have at most ${MAX_OVERLAYS} overlays`).default([]),
    /** Older projects: one level per lane for the whole video. Moved into the scenes' own levels below. */
    mix: z.object({ video: level, voice: level, music: level }).optional(),
  })
  .refine((t) => t.transitions.length === Math.max(0, t.scenes.length - 1), "There must be one transition between each pair of scenes")
  .transform(({ mix, ...t }) => (mix ? { ...t, scenes: t.scenes.map((s) => withMix(s, mix)) } : t));
export type Timeline = z.infer<typeof timelineSchema>;

export const emptyTimeline = (): Timeline => ({ ratio: "16:9", resolution: "1080p", scenes: [], transitions: [], sounds: [], tracks: [], overlays: [] });

const LANE_NAMES: Record<SoundKind, string> = { voice: "Voice-over", music: "Music", effect: "Sound effects" };
export type SoundLane = { key: string; kind: SoundKind; name: string; trackId?: string };

/** The sound tracks from top to bottom: each kind's own one, then the ones added for that kind. */
export function soundLanes(t: Pick<Timeline, "tracks">): SoundLane[] {
  return SOUND_KINDS.flatMap((kind): SoundLane[] => [
    { key: kind, kind, name: LANE_NAMES[kind] },
    ...t.tracks.filter((x) => x.kind === kind).map((x) => ({ key: `track:${x.id}`, kind, name: x.name, trackId: x.id })),
  ]);
}

/** The key of the lane a sound is on. One whose track is gone is on its kind's own track. */
export function laneKeyOf(s: Pick<Sound, "kind" | "trackId">, t: Pick<Timeline, "tracks">): string {
  return s.trackId && t.tracks.some((x) => x.id === s.trackId && x.kind === s.kind) ? `track:${s.trackId}` : s.kind;
}

/** Removes an added track; its sounds move to their kind's own track. */
export function withoutTrack<T extends Pick<Timeline, "tracks" | "sounds">>(t: T, trackId: string): T {
  return {
    ...t,
    tracks: t.tracks.filter((x) => x.id !== trackId),
    sounds: t.sounds.map((s) => (s.trackId === trackId ? { ...s, trackId: undefined } : s)),
  };
}

export function outputSize(t: Pick<Timeline, "ratio" | "resolution">): [number, number] {
  return SIZES[t.resolution][t.ratio];
}

export function xfadeName(name: TransitionName): string | null {
  return TRANSITIONS.find((t) => t.name === name)?.xfade ?? null;
}

/**
 * How long transition i really lasts: 0 for a cut, and never more than half of either scene it
 * joins, so overlaps can't run into each other.
 */
export function overlap(t: Pick<Timeline, "scenes" | "transitions">, i: number): number {
  const tr = t.transitions[i];
  if (!tr || tr.name === "Cut") return 0;
  return Math.max(0, Math.min(tr.d, t.scenes[i].d / 2, t.scenes[i + 1].d / 2));
}

/** When each scene starts. A transition overlaps the end of one scene with the start of the next. */
export function sceneStarts(t: Pick<Timeline, "scenes" | "transitions">): number[] {
  const out: number[] = [];
  let at = 0;
  t.scenes.forEach((s, i) => {
    out.push(at);
    at += s.d - overlap(t, i);
  });
  return out;
}

export function totalLength(t: Pick<Timeline, "scenes" | "transitions">): number {
  if (!t.scenes.length) return 0;
  const starts = sceneStarts(t);
  return starts[starts.length - 1] + t.scenes[t.scenes.length - 1].d;
}

/** The most clips a carousel export makes (Instagram's carousel limit). */
export const MAX_CAROUSEL_CLIPS = 20;
/** The shortest video Instagram takes, in a carousel too. */
export const MIN_CAROUSEL_CLIP_S = 3;

/**
 * Where the finished video is cut to give each scene its own clip (a carousel's slides): the
 * clips run back to back and cover the whole video. A transition is split at its middle, so each
 * clip keeps half of it. Times are on whole frames.
 */
export function sceneCuts(t: Pick<Timeline, "scenes" | "transitions">): { start: number; d: number }[] {
  if (!t.scenes.length) return [];
  const starts = sceneStarts(t);
  const edges = [0, ...t.scenes.slice(1).map((_, i) => snapToFrame(starts[i + 1] + overlap(t, i) / 2)), snapToFrame(totalLength(t))];
  return t.scenes.map((_, i) => ({ start: edges[i], d: Math.max(1 / FPS, edges[i + 1] - edges[i]) }));
}

/** The scene showing at a moment: during a transition, the one that is ending. */
export function sceneAt(t: Pick<Timeline, "scenes" | "transitions">, at: number): number {
  const starts = sceneStarts(t);
  for (let i = t.scenes.length - 1; i >= 0; i--) if (at >= starts[i] + overlap(t, i - 1) || i === 0) return i;
  return 0;
}

/** m:ss:ff at FPS frames a second. */
export function timecode(s: number): string {
  const f = Math.round(s * FPS);
  const whole = Math.floor(f / FPS);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}:${String(f % FPS).padStart(2, "0")}`;
}

export const snapToFrame = (s: number) => Math.round(s * FPS) / FPS;
export const round1 = (v: number) => Math.round(v * 10) / 10;

/** Title cards: text centered on a color. Font size is a share of the frame's height. */
export const TITLE_FONT = "600 {size} system-ui, -apple-system, 'Segoe UI', 'Noto Sans', 'Open Sans', sans-serif";
export const TITLE_SIZE = 0.09;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The page the renderer photographs for a title card (the editor draws the same with CSS). */
export function titleCardHtml(s: { color: string; textColor: string; text: string }, width: number, height: number): string {
  const font = TITLE_FONT.replace("{size}", `${Math.round(height * TITLE_SIZE)}px`);
  return `<!doctype html><html><body style="margin:0;width:${width}px;height:${height}px;background:${s.color};display:flex;align-items:center;justify-content:center;overflow:hidden"><div style="color:${s.textColor};font:${font};line-height:1.15;text-align:center;padding:0 8%;white-space:pre-wrap;overflow-wrap:anywhere">${escapeHtml(s.text)}</div></body></html>`;
}

/**
 * An overlay page made ready to show: no network (a content policy), and a see-through page
 * background, so only what it draws covers the video. `head` goes first in the head (before the
 * page's own scripts), `body` at the end of the body.
 */
export function overlayDoc(html: string, add: { head?: string; body?: string } = {}): string {
  const head = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:"><style>html,body{background:transparent!important}</style>${add.head ?? ""}`;
  const withHead = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + head) : head + html;
  const body = add.body ?? "";
  if (!body) return withHead;
  return /<\/body>/i.test(withHead) ? withHead.replace(/<\/body>/i, () => body + "</body>") : withHead + body;
}

/**
 * Where a clip quoted to go after scene `anchorId` goes now (scene numbers shift as clips are added):
 * after that scene, and after any clips quoted earlier for the same place (`earlier`, their scene ids),
 * so clips land in the order they were quoted. Null if the scene is gone.
 */
export function indexToPlaceAfter(scenes: { id: string }[], anchorId: string, earlier: ReadonlySet<string>): number | null {
  let i = scenes.findIndex((s) => s.id === anchorId);
  if (i < 0) return null;
  while (i + 1 < scenes.length && earlier.has(scenes[i + 1].id)) i++;
  return i;
}

/** The library items a timeline uses: its scenes' clips and images, and its sounds' audio. */
export function timelineAssetIds(t: { scenes: Scene[]; sounds?: Sound[] }): { media: string[]; audio: string[] } {
  const media = t.scenes.flatMap((s) => (s.type === "video" || s.type === "image" ? [s.assetId] : []));
  const audio = (t.sounds ?? []).flatMap((s) => (s.assetId ? [s.assetId] : []));
  return { media: [...new Set(media)], audio: [...new Set(audio)] };
}

/**
 * The editor's library list: the newest items, then the project's own ones that are older than
 * that list reaches (each once). Without them, a project's older clips show as "Missing".
 */
export function withProjectItems<T extends { id: string }>(recent: T[], used: T[]): T[] {
  const seen = new Set(recent.map((r) => r.id));
  return [...recent, ...used.filter((u) => !seen.has(u.id) && seen.add(u.id))];
}
