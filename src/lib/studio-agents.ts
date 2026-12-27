import { IMAGE_EFFECTS, MAX_SCENE_S, MIN_SCENE_S, RATIOS, TRANSITIONS, type ImageEffect, type TransitionName } from "@/lib/studio-timeline";

// Studio videos edited by a team of agents (lib/studio-team.ts), the way webpages and designs are
// built. A director agent plans the video: its beats, each scene's length, what footage to look for,
// the words on screen and the sounds. Then the team works at once: shot agents take the scenes from
// a queue (each searches the stock library, picks the clip that fits and brings it in), a titles
// agent writes the on-screen text as animated overlays, and a sound agent finds the sound effects.
// Everything is free (stock footage, Openverse sounds, overlays written on the Claude plan). Pure
// helpers and in-memory state.

export type Ratio = (typeof RATIOS)[number];
export type ScenePlan = { beat: string; d: number; footage: "video" | "photo"; query: string; effect?: ImageEffect; text: string; sound: string };
export type VideoPlan = { name: string; look: string; transition: TransitionName; scenes: ScenePlan[] };

export type StepStatus = "waiting" | "working" | "done" | "failed";
export type BuildShot = ScenePlan & {
  status: StepStatus;
  /** The shot agent on it. */
  agent?: number;
  /** What it's doing now ("searching “coffee pour”", "bringing it in"). */
  step?: string;
  /** The picked clip's preview and description. */
  thumb?: string;
  label?: string;
  /** The library asset, once brought in. */
  assetId?: string;
  kind?: "video" | "image";
};
export type BuildTitle = { scene: number; text: string; status: StepStatus; /** The shot agent helping with it (none: the titles agent). */ agent?: number };
export type BuildSound = { scene: number; query: string; status: StepStatus; label?: string };
export type VideoBuild = {
  phase: "planning" | "building" | "done" | "failed";
  name: string;
  ratio: Ratio;
  agents: number;
  /** Shot agents: the team minus the titles and sound agents. */
  shotAgents: number;
  startedAt: number;
  error?: string;
  brief: string;
  planText?: string;
  transition?: TransitionName;
  shots: BuildShot[];
  titles: BuildTitle[];
  sounds: BuildSound[];
  /** What the team did last, newest first (a few lines for the live view). */
  log: string[];
};

export const MIN_VIDEO_AGENTS = 3;
export const MAX_VIDEO_AGENTS = 8;
export const VIDEO_LENGTHS = [15, 30, 45, 60] as const;
const MAX_TEAM_SCENES = 16;

const g = globalThis as typeof globalThis & { __videoBuilds?: Map<string, VideoBuild> };
const builds = (g.__videoBuilds ??= new Map<string, VideoBuild>());
export const getVideoBuild = (id: string): VideoBuild | null => builds.get(id) ?? null;
export function setVideoBuild(id: string, b: VideoBuild) {
  builds.set(id, b);
  if (b.phase === "done" || b.phase === "failed") setTimeout(() => builds.get(id) === b && builds.delete(id), 10 * 60_000).unref?.();
}
export const note = (b: VideoBuild, line: string) => {
  b.log = [line, ...b.log].slice(0, 12);
};

const TRANSITION_NAMES = TRANSITIONS.map((t) => t.name);

export function directorSystem(ratio: Ratio, seconds: number): string {
  return [
    `You are the director of a team of agents editing a ${seconds}-second ${ratio} video (a reel, an ad, an explainer, a story) from stock footage, with animated words on screen and sound effects. Plan it quickly; the team starts as soon as you're done.`,
    'Reply with ONLY a JSON object, no explanation and no code fences: {"name": "...", "look": "...", "transition": "...", "scenes": [{"beat": "...", "d": 4, "footage": "video", "query": "...", "effect": "...", "text": "...", "sound": "..."}]}',
    "- name: a short title. look: the on-screen text style in one or two sentences every title follows: font feel, colours as hex, where text sits, how it moves.",
    `- transition: the transition between scenes, one of: ${TRANSITION_NAMES.join(", ")} (Cut or Crossfade suit most videos).`,
    `- scenes: in order, adding up to about ${seconds} seconds, ${Math.max(3, Math.round(seconds / 6))} to ${Math.min(MAX_TEAM_SCENES, Math.round(seconds / 2))} scenes. A hook first; a clear ending (a call to action, a payoff).`,
    `  beat: what this moment says or shows. d: seconds (${MIN_SCENE_S}–${Math.min(10, MAX_SCENE_S)}). footage: "video" (preferred) or "photo". query: 2–5 plain English words to search a stock library for the shot (concrete and visual: "barista pouring latte art", not "passion"). effect: for photos only, one of ${IMAGE_EFFECTS.join(", ")}. text: the words on screen during the scene (short: a hook, a fact, a step), or "" for none. sound: 1–3 words for a sound effect at the scene's start ("whoosh", "camera shutter", "crowd cheer"), or "" for none; use few.`,
  ].join("\n");
}

const num = (v: unknown, lo: number, hi: number, d: number) => {
  const x = Number(v);
  return Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : d;
};

/** The director's plan; throws a readable error when it can't be used. */
export function parseVideoPlan(text: string): VideoPlan {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  let o: Record<string, unknown> = {};
  try {
    o = start >= 0 && end > start ? (JSON.parse(text.slice(start, end + 1)) ?? {}) : {};
  } catch {
    throw new Error("The director agent's plan couldn't be read. Try again or reword the brief.");
  }
  const scenes = (Array.isArray(o.scenes) ? o.scenes : []).slice(0, MAX_TEAM_SCENES).flatMap((raw): ScenePlan[] => {
    const s = (raw ?? {}) as Record<string, unknown>;
    const query = String(s.query ?? "").trim().slice(0, 120);
    if (!query) return [];
    const footage = s.footage === "photo" ? "photo" : "video";
    const effect = IMAGE_EFFECTS.find((e) => e === s.effect);
    return [
      {
        beat: String(s.beat ?? "").slice(0, 300),
        d: Math.round(num(s.d, MIN_SCENE_S, 10, 4) * 10) / 10,
        footage,
        query,
        ...(footage === "photo" ? { effect: effect ?? "Ken Burns" } : {}),
        text: String(s.text ?? "").trim().slice(0, 160),
        sound: String(s.sound ?? "").trim().slice(0, 60),
      },
    ];
  });
  if (scenes.length < 2) throw new Error("The director agent planned too few scenes. Try again with more detail.");
  const transition = (TRANSITION_NAMES.find((t) => t === o.transition) ?? "Crossfade") as TransitionName;
  return { name: String(o.name ?? "Untitled video").trim().slice(0, 80) || "Untitled video", look: String(o.look ?? "").slice(0, 600), transition, scenes };
}

/** The stock orientation a project's shape wants. */
export const orientationOf = (ratio: Ratio) => (ratio === "16:9" ? "landscape" : ratio === "1:1" ? "square" : "portrait");

type Candidate = { id: number; kind: "photo" | "video"; width: number; height: number; durationS: number | null; alt: string };

/**
 * The stock item that fits a scene best: the right shape, long enough to fill it (videos), sharp
 * enough, and described in words close to the scene's. Null when there's nothing usable.
 */
export function pickCandidate<T extends Candidate>(items: T[], scene: Pick<ScenePlan, "d" | "query" | "beat">, ratio: Ratio): T | null {
  const words = new Set(`${scene.query} ${scene.beat}`.toLowerCase().match(/[a-z]{3,}/g) ?? []);
  const want = ratio === "16:9" ? 16 / 9 : ratio === "9:16" ? 9 / 16 : ratio === "4:5" ? 4 / 5 : 1;
  const score = (x: T) => {
    const shape = Math.abs(Math.log(x.width / x.height / want));
    const long = Math.max(x.width, x.height);
    const overlap = (x.alt.toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((w) => words.has(w)).length;
    return -shape * 3 + (long >= 1080 ? 1 : 0) + (x.kind === "video" && (x.durationS ?? 0) >= scene.d ? 1.5 : 0) + overlap * 0.6;
  };
  return items.length ? [...items].sort((a, b) => score(b) - score(a))[0] : null;
}
