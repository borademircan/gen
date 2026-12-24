import { overlap, sceneStarts, type Sound, type Timeline } from "./studio-timeline";

// How loud the voice-over and music lanes are over time: each scene can set its own level for
// them (on top of the sound's own volume). The editor's
// preview and the renderer both use this, so what you hear is what is rendered.

/** The level at the start, and each change after it: `by` how much, from `at`, taking `d` seconds. */
export type LaneLevels = { first: number; changes: { at: number; d: number; by: number }[] };

/** At a cut the level moves over this long, centred on it, so it doesn't click. */
const CUT_RAMP_S = 0.2;

/** A lane's level through the video, from each scene's own. During a transition it glides from one scene's to the next's. */
export function laneLevels(t: Pick<Timeline, "scenes" | "transitions">, kind: Sound["kind"]): LaneLevels {
  // Sound effects play at their own volume in every scene.
  if (kind === "effect") return { first: 1, changes: [] };
  const starts = sceneStarts(t);
  const of = (i: number) => t.scenes[i]?.levels?.[kind] ?? 1;
  const changes: LaneLevels["changes"] = [];
  for (let i = 1; i < t.scenes.length; i++) {
    const by = of(i) - of(i - 1);
    if (by === 0) continue;
    const o = overlap(t, i - 1);
    changes.push(o > 0 ? { at: starts[i], d: o, by } : { at: starts[i] - CUT_RAMP_S / 2, d: CUT_RAMP_S, by });
  }
  return { first: of(0), changes };
}

/** The lane's level at `at` seconds into the video. */
export function laneLevelAt(l: LaneLevels, at: number): number {
  return Math.max(0, l.changes.reduce((v, c) => v + c.by * Math.min(1, Math.max(0, (at - c.at) / c.d)), l.first));
}

const num = (v: number) => String(Number(v.toFixed(4)));

/** ffmpeg's volume filter for a sound that starts `start` seconds into the video, at `gain` on top of the lane's level. */
export function laneVolumeFilter(l: LaneLevels, start: number, gain: number): string {
  if (!l.changes.length) return `volume=${(gain * l.first).toFixed(3)}`;
  const sum = l.changes.map((c) => `+(${num(c.by)})*clip((t-(${num(c.at - start)}))/${num(c.d)},0,1)`).join("");
  return `volume='${num(gain)}*max(0,${num(l.first)}${sum})':eval=frame`;
}

/** Decibels for a loudness given as mean square (full scale is 0 dB); -Infinity for silence. */
export const toDb = (meanSquare: number) => (meanSquare > 0 ? 10 * Math.log10(meanSquare) : -Infinity);

/** "−18 dB", or "silent" below anything you'd hear. */
export const dbText = (db: number) => (db < -70 ? "silent" : `${db < -0.5 ? "−" : ""}${Math.abs(Math.round(db))} dB`);
