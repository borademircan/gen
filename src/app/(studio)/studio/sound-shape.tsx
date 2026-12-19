"use client";

import { memo, useEffect, useMemo, useState } from "react";
import { dbText, laneLevelAt, toDb, type LaneLevels } from "@/lib/studio-sound";

// The sound of a clip, voice or music drawn on its timeline block, with its loudness in decibels.

/** Loudness (mean square, all channels) of each STEP_S of a file; null if it has no sound. */
export type Loudness = Float32Array | null;
const STEP_S = 0.05;
const RATE = 22050;
/** The quietest level the shape draws; the block's full height is 0 dB. */
const FLOOR_DB = -48;
/** Pauses quieter than this don't count towards a block's average. */
const GATE = 1e-6;
const MAX_POINTS = 1200;

const known = new Map<string, Loudness>(); // by the file's own URL
const listeners = new Set<() => void>();
let queue: Promise<void> = Promise.resolve(); // one file at a time: decoding is heavy
const asked = new Set<string>();

async function measure(local: string): Promise<Loudness> {
  const data = await (await fetch(local)).arrayBuffer();
  // Decoding fails for a file with no sound track.
  const audio = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(data).catch(() => null);
  if (!audio) return null;
  const step = Math.round(RATE * STEP_S);
  const out = new Float32Array(Math.ceil(audio.length / step));
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const ch = audio.getChannelData(c);
    for (let i = 0; i < ch.length; i++) out[Math.floor(i / step)] += (ch[i] * ch[i]) / (step * audio.numberOfChannels);
  }
  return out;
}

/** Measures each file once its local copy is in (`local` differs from `url` then). Returns a lookup; undefined = not yet. */
export function useLoudness(files: { url: string; local: string }[]): (url: string) => Loudness | undefined {
  const [, bump] = useState(0);
  const key = files
    .filter((f) => f.local !== f.url)
    .map((f) => `${f.url}\t${f.local}`)
    .join("\n");
  useEffect(() => {
    const changed = () => bump((n) => n + 1);
    listeners.add(changed);
    for (const line of key ? key.split("\n") : []) {
      const [url, local] = line.split("\t");
      if (asked.has(url)) continue;
      asked.add(url);
      queue = queue.then(async () => {
        known.set(url, await measure(local).catch(() => null));
        for (const l of listeners) l();
      });
    }
    return () => void listeners.delete(changed);
  }, [key]);
  return (url) => known.get(url);
}

/** Loudness at a moment of the file, before any level. */
export const loudnessAt = (l: Loudness | undefined, at: number) => l?.[Math.floor(at / STEP_S)] ?? 0;

/**
 * The shape and the average decibels of `d` seconds of a file from `inS`, after its levels: `gain`,
 * and the lane's level per scene when there is one (`at`: where the block starts in the video).
 */
export const SoundShape = memo(function SoundShape({
  loudness,
  inS,
  d,
  gain,
  lane,
  at = 0,
  fadeIn = 0,
  fadeOut = 0,
  className,
  label = true,
}: {
  loudness: Loudness | undefined;
  inS: number;
  d: number;
  gain: number;
  lane?: LaneLevels;
  at?: number;
  fadeIn?: number;
  fadeOut?: number;
  className: string;
  /** Show the decibels (there's room for them). */
  label?: boolean;
}) {
  const { path, points, db } = useMemo(() => {
    if (!loudness) return { path: "", points: 1, db: -Infinity };
    const points = Math.max(1, Math.min(MAX_POINTS, Math.ceil(d / STEP_S)));
    const step = d / points;
    let total = 0;
    let counted = 0;
    const tops: string[] = [];
    for (let k = 0; k < points; k++) {
      const t = k * step;
      const from = Math.floor((inS + t) / STEP_S);
      const to = Math.max(from + 1, Math.floor((inS + t + step) / STEP_S));
      const fade = Math.min(1, fadeIn > 0 ? t / fadeIn : 1, fadeOut > 0 ? (d - t) / fadeOut : 1);
      const level = gain * fade * (lane ? laneLevelAt(lane, at + t) : 1);
      // The loudest of the steps this point covers, so short sounds still show when zoomed out.
      let top = 0;
      for (let j = from; j < to; j++) {
        const raw = loudness[j] ?? 0;
        top = Math.max(top, raw);
        if (raw <= GATE) continue;
        total += raw * level * level;
        counted++;
      }
      const y = Math.min(1, Math.max(0, toDb(top * level * level) / FLOOR_DB)).toFixed(3);
      tops.push(`L${k} ${y}L${k + 1} ${y}`);
    }
    return { path: `M0 1${tops.join("")}L${points} 1Z`, points, db: counted ? toDb(total / counted) : -Infinity };
  }, [loudness, inS, d, gain, lane, at, fadeIn, fadeOut]);
  if (!loudness) return null;
  return (
    <>
      <svg viewBox={`0 0 ${points} 1`} preserveAspectRatio="none" aria-hidden="true" className={`pointer-events-none absolute inset-x-0 bottom-0 w-full ${className}`}>
        <path d={path} fill="currentColor" />
      </svg>
      {label && (
        <span title="Average loudness after its levels. 0 dB is the loudest there is." className="absolute top-1/2 right-2.5 z-10 -translate-y-1/2 rounded-chip bg-canvas/75 px-1 font-mono text-[10px] leading-4 text-ink tabular-nums">
          {dbText(db)}
        </span>
      )}
    </>
  );
});

/** How loud everything together is at the playhead: a bar and the decibels. */
export function LoudnessMeter({ meanSquare }: { meanSquare: number }) {
  const db = toDb(meanSquare);
  const share = Math.min(1, Math.max(0, 1 - db / FLOOR_DB));
  return (
    <span role="img" aria-label={`Sound at the playhead: ${dbText(db)}`} title="All the sound at the playhead. 0 dB is the loudest there is." className="flex items-center gap-1.5">
      <span className="h-1.5 w-16 overflow-hidden rounded-full bg-white/12">
        <span className={`block h-full rounded-full ${db > -6 ? "bg-danger" : db > -12 ? "bg-warning" : "bg-brand-mist"}`} style={{ width: `${share * 100}%` }} />
      </span>
      <span className="w-12 font-mono text-micro text-ink-muted tabular-nums">{dbText(db)}</span>
    </span>
  );
}

// A media element's own volume stops at 100%; louder than that goes through a gain node.
let context: AudioContext | null = null;
const gains = new WeakMap<HTMLMediaElement, GainNode>();

/** Sets how loud an element plays, from 0 to above 1 (as the render does). */
export function setLoudness(el: HTMLMediaElement, level: number) {
  const v = Math.max(0, level);
  let node = gains.get(el);
  if (!node && v > 1) {
    context ??= new AudioContext();
    node = context.createGain();
    context.createMediaElementSource(el).connect(node).connect(context.destination);
    gains.set(el, node);
  }
  if (!node) {
    el.volume = v;
    return;
  }
  el.volume = 1;
  node.gain.value = v;
  if (context?.state === "suspended") void context.resume();
}
