import type { Timeline } from "@/lib/studio-timeline";

// The editor's undo and redo: the timelines before this one and the ones undone.

/** Which press of the mouse a change came with, whether it was still down, and when. */
export type ChangeStamp = { press: number; held: boolean; at: number };
export type History = { past: Timeline[]; now: Timeline; future: Timeline[]; last: ChangeStamp | null };

const MAX_STEPS = 100;
/** Changes closer together than this (typing, a slider moved by keys) are one step. */
const BURST_MS = 800;

export const startHistory = (now: Timeline): History => ({ past: [], now, future: [], last: null });

/** The scenes, sounds and overlays there are: adding, removing or moving one is always its own step. */
const shape = (t: Timeline) => JSON.stringify([t.scenes.map((s) => s.id), t.sounds.map((s) => s.id), t.overlays.map((o) => o.id)]);

/** The timeline changed to `next`: a new step to undo, or part of the last one (the same drag, or the same burst of typing). */
export function recordChange(h: History, next: Timeline, stamp: ChangeStamp): History {
  if (next === h.now) return h;
  const same = h.last !== null && h.last.press === stamp.press && (stamp.held || stamp.at - h.last.at < BURST_MS) && shape(h.now) === shape(next);
  if (same) return { ...h, now: next, future: [], last: stamp };
  if (JSON.stringify(next) === JSON.stringify(h.now)) return { ...h, now: next };
  return { past: [...h.past.slice(1 - MAX_STEPS), h.now], now: next, future: [], last: stamp };
}

export function stepBack(h: History): History {
  const before = h.past.at(-1);
  return before ? { past: h.past.slice(0, -1), now: before, future: [h.now, ...h.future], last: null } : h;
}

export function stepForward(h: History): History {
  const [after, ...future] = h.future;
  return after ? { past: [...h.past, h.now], now: after, future, last: null } : h;
}
