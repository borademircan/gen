"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import type { AssetView, GenerationView } from "@/lib/generations";
import { estimateVideoMicros, formatUsd, MICROS } from "@/lib/pricing";
import type { EffectItem } from "@/lib/effects";
import type { StockItem } from "@/lib/stock";
import type { AnimationScene, MediaItem, SoundItem, StudioProject } from "@/lib/studio";
import {
  FPS,
  MAX_OVERLAYS,
  MAX_SCENE_S,
  MAX_SOUNDS,
  MAX_TRACKS,
  MIN_SCENE_S,
  RATIOS,
  RESOLUTIONS,
  TITLE_FONT,
  TITLE_SIZE,
  TRANSITIONS,
  IMAGE_EFFECTS,
  effectView,
  laneKeyOf,
  MAX_CAROUSEL_CLIPS,
  outputSize,
  overlap,
  overlayDoc,
  sceneAt,
  sceneStarts,
  snapToFrame,
  soundLanes,
  timecode,
  totalLength,
  withoutTrack,
  type ImageEffect,
  type Overlay,
  type Scene,
  type Sound,
  type SoundKind,
  type Timeline,
  type Track,
} from "@/lib/studio-timeline";
import { laneLevelAt, laneLevels } from "@/lib/studio-sound";
import { CLOCK_JS } from "@/lib/animation/clock";
import { useIdle } from "@/components/use-idle";
import type { ModelOption } from "../create-image";
import { postGeneration, useGenerationStreams } from "../use-generation-streams";
import { VoicePreview } from "../voice-preview";
import { useClipCache } from "./clip-cache";
import { recordChange, startHistory, stepBack, stepForward, type ChangeStamp } from "./history";
import { LoudnessMeter, loudnessAt, setLoudness, SoundShape, useLoudness } from "./sound-shape";
import { STUDIO_CHANGED } from "./studio-events";
import { Icon, IconButton, TransitionIcon, tipAt, type IconName } from "./studio-icons";
import { ChatToggle } from "@/components/chat-toggle";
import { IconLink, Select, Slider, Spinner, IconButton as UiButton, cn } from "@/components/ui";
import { PrivateToggle } from "../private-toggle";
import { Menu } from "../deck/menu";

type Sel = { k: "s" | "t" | "a" | "o"; i: number } | null;
type Modal = null | { step: "menu" } | { step: "pick"; type: "video" | "image"; replace?: number } | { step: "sound" } | { step: "tracks" } | { step: "overlay" };

const newId = () => crypto.randomUUID().slice(0, 13);
/** Whether the dock (controls, timeline, footer) was last hidden. */
const DOCK_KEY = "gen-studio-dock";
function subscribeDock(changed: () => void) {
  window.addEventListener(DOCK_KEY, changed);
  window.addEventListener("storage", changed);
  return () => {
    window.removeEventListener(DOCK_KEY, changed);
    window.removeEventListener("storage", changed);
  };
}
const clampLen = (v: number) => Math.min(MAX_SCENE_S, Math.max(MIN_SCENE_S, snapToFrame(v)));
const thumb = (m: MediaItem | undefined) => (m ? (m.url.startsWith("/media/") ? `${m.url}?w=800` : m.type === "image" ? m.url : undefined) : undefined);
const TYPE_LABEL: Record<Scene["type"], string> = { video: "Video", image: "Image", color: "Color screen", text: "Title card", gen: "Generated scene" };
const TYPE_ICON: Record<Scene["type"], IconName> = { video: "video", image: "image", color: "color", text: "text", gen: "sparkles" };
// Clip colours on the timeline, by kind: the port colours mixed down so white text stays readable.
const tint = (color: string, pct = 42) => `color-mix(in oklab, ${color} ${pct}%, var(--color-surface-2))`;
const VIDEO_COLOR = tint("var(--color-port-video)");
const STRIPES = `repeating-linear-gradient(135deg, ${tint("var(--color-accent)", 22)} 0 8px, ${tint("var(--color-accent)", 46)} 8px 16px)`;
/** A form control's look (the kit's field style without a set width or height). */
const FIELD =
  "rounded-control border border-line-strong bg-surface-1/80 px-2.5 py-1.5 text-body text-ink placeholder:text-ink-faint outline-none transition-[border-color,box-shadow] duration-(--dur-fast) focus:border-line-focus focus:shadow-[0_0_0_3px_rgb(155_107_255_/_0.18)] disabled:opacity-50";
/** The footer's small controls. */
const MINI_FIELD = "h-7 shrink-0 rounded-chip border border-line-strong bg-surface-2/80 px-1.5 text-caption text-ink outline-none transition-colors focus:border-line-focus [&::-webkit-inner-spin-button]:appearance-none";
const SWATCH = "h-7 w-9 shrink-0 cursor-pointer rounded-chip border border-line-strong bg-surface-2";
const FOOTER_LINE = "flex shrink-0 items-center gap-1.5";

/** A selection's name and the time it covers, at the start of the footer. */
function FooterTitle({ icon, title, hint, at, d }: { icon: IconName; title: string; hint?: string; at: number; d: number }) {
  return (
    <div className="shrink-0 text-micro leading-tight whitespace-nowrap" title={hint}>
      <p className="flex items-center gap-1 font-medium text-ink">
        <Icon name={icon} className="size-3 text-ink-faint" />
        {title}
      </p>
      <p className="font-mono text-ink-faint tabular-nums">
        {timecode(at)} – {timecode(at + d)}
      </p>
    </div>
  );
}

/** A number of seconds in the footer, after a short word for it. */
function Seconds({ word, label, value, onChange, min = 0, max }: { word: string; label: string; value: number; onChange: (v: number) => void; min?: number; max?: number }) {
  return (
    <label className="flex shrink-0 items-center gap-0.5 whitespace-nowrap" title={label}>
      {word}
      <input type="number" min={min} max={max} step={0.1} value={Number(value.toFixed(2))} onChange={(e) => onChange(Number(e.target.value) || 0)} aria-label={`${label}, in seconds`} className={`w-11 text-center ${MINI_FIELD}`} />s
    </label>
  );
}

/** A sound level in the footer: mute button and slider (double-click resets); the percentage is in its tooltip. */
function Level({ icon, label, value, onChange }: { icon: IconName; label: string; value: number; onChange: (v: number) => void }) {
  return (
    <div className="flex shrink-0 items-center gap-1">
      <IconButton size="sm" icon={icon} label={value === 0 ? `Unmute: ${label}` : `Mute: ${label}`} variant={value === 0 ? "danger" : "ghost"} onClick={() => onChange(value === 0 ? 1 : 0)} />
      <span className="flex w-12">
        <Slider min={0} max={2} step={0.05} value={value} onChange={(e) => onChange(Number(e.target.value))} onDoubleClick={() => onChange(1)} aria-label={`${label} level`} aria-valuetext={`${Math.round(value * 100)}%`} title={`${label}: ${Math.round(value * 100)}% · double-click to reset`} />
      </span>
    </div>
  );
}

const isTyping = (el: EventTarget | null) => el instanceof HTMLElement && !!el.closest("input, textarea, select, [contenteditable=true]");
const assetOf = (s: Scene) => (s.type === "video" || s.type === "image" ? s.assetId : undefined);
/** The shortest piece a sound can be trimmed or split to. */
const MIN_SOUND_S = 0.1;
const SOUND_LABEL: Record<SoundKind, string> = { voice: "Voice-over", music: "Music", effect: "Sound effect" };
const SOUND_ICON: Record<SoundKind, IconName> = { voice: "mic", music: "music", effect: "volume" };
const SOUND_COLOR: Record<SoundKind, string> = { voice: tint("var(--color-port-audio)"), music: tint("var(--color-port-text)"), effect: tint("var(--color-port-lora)") };
// Under the scenes on the timeline: one row per sound track, then the overlays.
const FIRST_LANE_TOP = 74;
const LANE_STEP = 20;
const OVERLAY_COLOR = tint("var(--color-port-image)");

/** Studio: scenes on a timeline, transitions between them, trim to the frame, render with the worker. */
export function StudioEditor({
  project,
  media,
  bridgeModels,
  animateModels,
  audio,
  voiceModels,
  musicEngines,
  generating,
}: {
  project: StudioProject;
  media: MediaItem[];
  bridgeModels: ModelOption[];
  animateModels: ModelOption[];
  audio: SoundItem[];
  voiceModels: ModelOption[];
  musicEngines: MusicEngines;
  generating: GenerationView[];
}) {
  const router = useRouter();
  const [name, setName] = useState(project.name);
  const [history, setHistory] = useState(() => startHistory(project.timeline));
  const tl = history.now;
  // One press of the mouse (a drag, a click) is one step to undo; so is a burst of typing.
  const press = useRef({ id: 0, held: false });
  useEffect(() => {
    const down = () => (press.current = { id: press.current.id + 1, held: true });
    const up = () => (press.current = { ...press.current, held: false });
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
    };
  }, []);
  const setTl = useCallback((next: Timeline | ((prev: Timeline) => Timeline)) => {
    const stamp: ChangeStamp = { press: press.current.id, held: press.current.held, at: performance.now() };
    setHistory((h) => recordChange(h, typeof next === "function" ? next(h.now) : next, stamp));
  }, []);
  const [uploaded, setUploaded] = useState<MediaItem[]>([]);
  const [uploadedAudio, setUploadedAudio] = useState<SoundItem[]>([]);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [view, setView] = useState<"cards" | "time" | "board">("time");
  // The dock (controls, timeline, footer) shows or hides; the choice is kept for next time.
  const dock = !useSyncExternalStore(subscribeDock, () => window.localStorage.getItem(DOCK_KEY) === "hidden", () => false);
  function toggleDock() {
    window.localStorage.setItem(DOCK_KEY, dock ? "hidden" : "shown");
    window.dispatchEvent(new Event(DOCK_KEY));
  }
  const [px, setPx] = useState(40);
  const [sel, setSel] = useState<Sel>(project.timeline.scenes.length ? { k: "s", i: 0 } : null);
  const [modal, setModal] = useState<Modal>(null);
  const [save, setSave] = useState<{ state: "saved" | "saving" | "error"; error?: string }>({ state: "saved" });
  const [note, setNote] = useState<string | null>(null);
  const [renderBusy, setRenderBusy] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);
  /** The Render button's menu (single video or video carousel), open while set. */
  const [renderMenu, setRenderMenu] = useState<HTMLElement | null>(null);
  /** What the last render started was, for the note under the toolbar. */
  const [renderedAs, setRenderedAs] = useState<"video" | "carousel">("video");
  // Clips generated between two scenes: each waits in the timeline as a "gen" scene until it's ready.
  const { items: genItems, add: addGen } = useGenerationStreams(generating);
  const genById = useMemo(() => new Map(genItems.map((g) => [g.id, g])), [genItems]);
  const scroller = useRef<HTMLDivElement>(null);

  const readyClips = useMemo(
    () => new Map(genItems.flatMap((g) => (g.status === "succeeded" ? g.assets.filter((a) => a.type === "video").slice(0, 1).map((a) => [g.id, a] as const) : []))),
    [genItems],
  );
  const allMedia = useMemo(() => {
    const generated = [...readyClips.values()].map((a): MediaItem => ({ id: a.id, type: "video", url: a.url, label: "Generated scene", durationS: a.durationS, width: a.width, height: a.height }));
    const mine = [...uploaded, ...generated];
    return [...mine, ...media.filter((m) => !mine.some((u) => u.id === m.id))];
  }, [uploaded, media, readyClips]);
  const byId = useMemo(() => new Map(allMedia.map((m) => [m.id, m])), [allMedia]);
  // Voices made from a script: each waits on the sound track until its audio is ready.
  const readyVoices = useMemo(
    () => new Map(genItems.flatMap((g) => (g.status === "succeeded" ? g.assets.filter((a) => a.type === "audio").slice(0, 1).map((a) => [g.id, a] as const) : []))),
    [genItems],
  );
  const allAudio = useMemo(() => {
    const made = [...readyVoices.entries()].map(([, a]): SoundItem => ({ id: a.id, url: a.url, label: "Voice", durationS: a.durationS }));
    const mine = [...uploadedAudio, ...made];
    return [...mine, ...audio.filter((m) => !mine.some((u) => u.id === m.id))];
  }, [uploadedAudio, audio, readyVoices]);
  const audioById = useMemo(() => new Map(allAudio.map((m) => [m.id, m])), [allAudio]);
  const genOf = (s: Scene) => (s.type === "gen" ? (genById.get(s.generationId) ?? null) : undefined);
  const itemOf = (s: Scene) => {
    const id = assetOf(s);
    return id ? byId.get(id) : undefined;
  };
  const starts = useMemo(() => sceneStarts(tl), [tl]);
  const total = useMemo(() => totalLength(tl), [tl]);
  const clipVolume = (sc: Scene) => (sc.type === "video" ? (sc.volume ?? 1) : 0);
  const lanes = useMemo(() => ({ voice: laneLevels(tl, "voice"), music: laneLevels(tl, "music"), effect: laneLevels(tl, "effect") }), [tl]);
  const rows = soundLanes(tl);
  const laneTop = (x: Sound) => FIRST_LANE_TOP + LANE_STEP * rows.findIndex((l) => l.key === laneKeyOf(x, tl));
  const overlayTop = FIRST_LANE_TOP + LANE_STEP * rows.length;
  const soundEnd = useMemo(() => tl.sounds.reduce((m, so) => Math.max(m, so.start + so.d), 0), [tl.sounds]);
  const overlayEnd = useMemo(() => tl.overlays.reduce((m, o) => Math.max(m, o.start + o.d), 0), [tl.overlays]);
  const [W, H] = outputSize(tl);

  // A generated scene's clip is ready: it becomes an ordinary video scene (the server does the same on load).
  // Adjusted while rendering, once per newly finished job.
  const withFinished = (t: Timeline): Timeline => ({
    ...t,
    scenes: t.scenes.map((sc): Scene => {
      const clip = sc.type === "gen" ? readyClips.get(sc.generationId) : undefined;
      return clip ? { id: sc.id, type: "video", name: sc.name, d: sc.d, assetId: clip.id, inS: 0, ...(sc.prompt ? { prompt: sc.prompt } : {}), ...(sc.levels ? { levels: sc.levels } : {}) } : sc;
    }),
    sounds: t.sounds.map((so): Sound => {
      const a = !so.assetId && so.generationId ? readyVoices.get(so.generationId) : undefined;
      return a ? { ...so, assetId: a.id, d: a.durationS ?? so.d } : so;
    }),
  });
  const readyKey = [...readyClips.keys(), ...readyVoices.keys()].sort().join(",");
  const [appliedKey, setAppliedKey] = useState("");
  if (readyKey !== appliedKey) {
    setAppliedKey(readyKey);
    setHistory((h) => ({ ...h, now: withFinished(h.now) }));
  }

  // ---------- Undo and redo ----------
  function travel(step: typeof stepBack) {
    const next = step(history);
    if (next === history) return;
    // A step from before a clip or voice was finished gets it filled in too.
    const now = withFinished(next.now);
    setHistory({ ...next, now });
    setPlaying(false);
    if (!sel) return;
    if (sel.k === "t") return setSel(sel.i < now.transitions.length ? sel : null);
    // Keep the same thing selected, or the one before it when it's gone (the first half of an undone split).
    const ids = (t: Timeline) => (sel.k === "s" ? t.scenes : sel.k === "a" ? t.sounds : t.overlays).map((x) => x.id);
    const still = ids(now);
    const keep = ids(tl).slice(0, sel.i + 1).findLast((id) => still.includes(id));
    setSel(keep ? { k: sel.k, i: still.indexOf(keep) } : null);
  }
  const undo = () => travel(stepBack);
  const redo = () => travel(stepForward);

  // ---------- Saving: shortly after each change, and right before a render ----------
  const latest = useRef({ name, tl });
  useEffect(() => {
    latest.current = { name, tl };
  }, [name, tl]);
  const timer = useRef<number | undefined>(undefined);
  const first = useRef(true);
  const saveNow = useCallback(async (): Promise<boolean> => {
    window.clearTimeout(timer.current);
    setSave({ state: "saving" });
    const res = await fetch(`/api/studio/${project.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: latest.current.name.trim() || "Untitled video", timeline: latest.current.tl }),
    }).catch(() => null);
    if (res?.ok) {
      setSave({ state: "saved" });
      return true;
    }
    const data = (await res?.json().catch(() => ({}))) as { error?: string } | undefined;
    setSave({ state: "error", error: data?.error ?? "Couldn't save. Check your connection." });
    return false;
  }, [project.id]);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void saveNow(), 700);
  }, [name, tl, saveNow]);

  // The Assistant changed the project: load it, so the next save doesn't put the old copy back.
  useEffect(() => {
    const reload = async () => {
      window.clearTimeout(timer.current);
      const res = await fetch(`/api/studio/${project.id}`).catch(() => null);
      const data = (await res?.json().catch(() => null)) as { project?: StudioProject; generating?: GenerationView[] } | null;
      if (!res?.ok || !data?.project) return;
      for (const g of data.generating ?? []) addGen(g);
      setTl(data.project.timeline);
      setName(data.project.name);
      setSel((cur) => (cur?.k === "s" && cur.i >= data.project!.timeline.scenes.length ? null : cur));
      router.refresh();
    };
    window.addEventListener(STUDIO_CHANGED, reload);
    return () => window.removeEventListener(STUDIO_CHANGED, reload);
  }, [project.id, router, addGen, setTl]);

  // ---------- Time ----------
  const tRef = useRef(t);
  const totalRef = useRef(total);
  useEffect(() => {
    tRef.current = t;
    totalRef.current = total;
  }, [t, total]);
  const shownT = Math.min(t, total);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const next = tRef.current + (now - last) / 1000;
      last = now;
      if (next >= totalRef.current) {
        tRef.current = totalRef.current;
        setT(totalRef.current);
        setPlaying(false);
        return;
      }
      tRef.current = next;
      setT(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  function togglePlay() {
    if (!tl.scenes.length) return;
    if (playing) {
      setPlaying(false);
      setT(snapToFrame(tRef.current));
    } else {
      if (tRef.current >= total - 1 / FPS) {
        tRef.current = 0;
        setT(0);
      }
      setPlaying(true);
    }
  }

  function seek(to: number) {
    const v = snapToFrame(Math.max(0, Math.min(totalRef.current, to)));
    tRef.current = v;
    setT(v);
  }

  function stepFrames(n: number) {
    setPlaying(false);
    const next = snapToFrame(Math.max(0, Math.min(total, tRef.current + n / FPS)));
    tRef.current = next;
    setT(next);
    if (sel?.k === "s" && tl.scenes.length) setSel({ k: "s", i: sceneAt(tl, next) });
  }

  // Keep the playhead in view on the timeline.
  useEffect(() => {
    const el = scroller.current;
    if (view !== "time" || !el) return;
    const x = shownT * px;
    if (x < el.scrollLeft + 24 || x > el.scrollLeft + el.clientWidth - 24) el.scrollLeft = x - el.clientWidth / 2;
  }, [shownT, px, view]);

  // ---------- Zoom ----------
  const setZoom = useCallback((v: number) => setPx(Math.min(400, Math.max(8, v))), []);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      setPx((p) => Math.min(400, Math.max(8, p * (e.deltaY < 0 ? 1.12 : 1 / 1.12))));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [view]);
  const fit = () => {
    if (scroller.current && total > 0) setZoom((scroller.current.clientWidth - 90) / total);
  };

  // ---------- Editing ----------
  function apply(fn: (d: Timeline) => void): Timeline {
    const d = structuredClone(tl);
    fn(d);
    setTl(d);
    setNote(null);
    return d;
  }

  function addScene(scene: Scene) {
    const next = apply((d) => {
      if (d.scenes.length) d.transitions.push({ name: "Crossfade", d: 0.8 });
      d.scenes.push(scene);
    });
    const i = next.scenes.length - 1;
    setSel({ k: "s", i });
    seekAfter(sceneStarts(next)[i], totalLength(next));
    setModal(null);
  }

  function seekAfter(to: number, newTotal: number) {
    totalRef.current = newTotal;
    seek(to);
  }

  /** A library item as a scene; `part` is one scene of an animation (that stretch of its video). */
  function sceneFor(m: MediaItem, part?: AnimationScene): Scene {
    if (m.type === "image") return { id: newId(), type: "image", name: m.label.slice(0, 80), assetId: m.id, d: 3 };
    if (part) return { id: newId(), type: "video", name: part.title.slice(0, 80) || m.label.slice(0, 80), assetId: m.id, inS: snapToFrame(part.start), d: clampLen(part.end - part.start) };
    return { id: newId(), type: "video", name: m.label.slice(0, 80), assetId: m.id, inS: 0, d: clampLen(m.durationS ?? 5) };
  }

  function pick(m: MediaItem, part?: AnimationScene) {
    if (modal?.step === "pick" && modal.replace != null) {
      const i = modal.replace;
      apply((d) => {
        const old = d.scenes[i];
        const next = sceneFor(m, part);
        // Replacing keeps the scene's place, its lane levels and, for whole clips and images, its length.
        d.scenes[i] = { ...next, id: old.id, d: part ? next.d : old.d, ...(old.levels ? { levels: old.levels } : {}) } as Scene;
      });
      setModal(null);
      return;
    }
    addScene(sceneFor(m, part));
  }

  function remove(i: number) {
    apply((d) => {
      d.scenes.splice(i, 1);
      if (d.transitions.length) d.transitions.splice(Math.min(i, d.transitions.length - 1), 1);
    });
    setSel(tl.scenes.length > 1 ? { k: "s", i: Math.max(0, i - 1) } : null);
  }

  function duplicate(i: number) {
    apply((d) => {
      d.scenes.splice(i + 1, 0, { ...d.scenes[i], id: newId(), name: `${d.scenes[i].name} copy`.slice(0, 80) });
      d.transitions.splice(i, 0, { name: "Cut", d: 0 });
    });
    setSel({ k: "s", i: i + 1 });
  }

  function move(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= tl.scenes.length) return;
    apply((d) => {
      [d.scenes[i], d.scenes[j]] = [d.scenes[j], d.scenes[i]];
    });
    setSel({ k: "s", i: j });
  }

  /** Cuts what's selected at the playhead: a voice-over or music track, else the scene there. */
  function split() {
    if (sel?.k === "a" && tl.sounds[sel.i]) return splitSound(sel.i);
    if (sel?.k === "o" && tl.overlays[sel.i]) return setNote("An overlay can't be split. Select a scene, voice-over or music track first.");
    if (!tl.scenes.length) return;
    const i = sceneAt(tl, tRef.current);
    const s = tl.scenes[i];
    if (s.type === "gen") {
      setNote("Wait for the generated scene to finish before splitting it.");
      return;
    }
    const local = snapToFrame(tRef.current - starts[i]);
    if (local < MIN_SCENE_S || s.d - local < MIN_SCENE_S) {
      setNote(`To split, put the playhead at least ${MIN_SCENE_S} s inside a scene.`);
      return;
    }
    apply((d) => {
      const a = { ...s, d: local } as Scene;
      const b = { ...s, id: newId(), name: `${s.name} (2)`.slice(0, 80), d: snapToFrame(s.d - local) } as Scene;
      if (b.type === "video" && s.type === "video") b.inS = snapToFrame(s.inS + local);
      d.scenes.splice(i, 1, a, b);
      d.transitions.splice(i, 0, { name: "Cut", d: 0 });
    });
    setSel({ k: "s", i: i + 1 });
  }

  function setLength(i: number, v: number) {
    apply((d) => {
      d.scenes[i].d = clampLen(v);
    });
  }

  function update(i: number, patch: Partial<Scene>) {
    apply((d) => {
      d.scenes[i] = { ...d.scenes[i], ...patch } as Scene;
    });
  }

  // ---------- Sounds ----------
  function addSound(item: SoundItem, kind: Sound["kind"]) {
    if (tl.sounds.length >= MAX_SOUNDS) return setNote(`A video can have at most ${MAX_SOUNDS} sounds.`);
    const start = snapToFrame(tRef.current >= total - 1 / FPS ? 0 : tRef.current);
    const d = Math.max(0.1, item.durationS ?? 10);
    const sound: Sound = { id: newId(), kind, name: item.label.replace(/^Voice: /, "").slice(0, 80), assetId: item.id, start, inS: 0, d, volume: kind === "music" ? 0.4 : 1, fadeIn: 0, fadeOut: kind === "music" ? 1.5 : 0 };
    const next = apply((dd) => void dd.sounds.push(sound));
    setSel({ k: "a", i: next.sounds.length - 1 });
    setModal(null);
  }

  function updateSound(k: number, patch: Partial<Sound>) {
    apply((d) => {
      d.sounds[k] = { ...d.sounds[k], ...patch };
    });
  }

  function splitSound(k: number) {
    const x = tl.sounds[k];
    const what = SOUND_LABEL[x.kind].toLowerCase();
    if (!x.assetId) return setNote(`Wait for the ${what} to finish before splitting it.`);
    if (tl.sounds.length >= MAX_SOUNDS) return setNote(`A video can have at most ${MAX_SOUNDS} sounds.`);
    const local = snapToFrame(tRef.current - x.start);
    if (local < MIN_SOUND_S || x.d - local < MIN_SOUND_S) return setNote(`To split the ${what}, put the playhead inside it.`);
    setNote(null);
    apply((d) => {
      // The fades stay at the outer ends, so the two halves play on without a dip.
      const a: Sound = { ...x, d: local, fadeIn: Math.min(x.fadeIn, local), fadeOut: 0 };
      const b: Sound = { ...x, id: newId(), name: `${x.name} (2)`.slice(0, 80), start: snapToFrame(x.start + local), inS: snapToFrame(x.inS + local), d: snapToFrame(x.d - local), fadeIn: 0, fadeOut: Math.min(x.fadeOut, x.d - local) };
      d.sounds.splice(k, 1, a, b);
    });
    setSel({ k: "a", i: k + 1 });
  }

  function removeSound(k: number) {
    apply((d) => void d.sounds.splice(k, 1));
    setSel(null);
  }

  function updateOverlay(k: number, patch: Partial<Overlay>) {
    apply((d) => {
      if (d.overlays[k]) Object.assign(d.overlays[k], patch);
    });
  }

  function removeOverlay(k: number) {
    apply((d) => void d.overlays.splice(k, 1));
    setSel(null);
  }

  /** Claude writes a new overlay or changes one; only the overlays are taken from the answer. */
  async function overlayRequest(method: "POST" | "PATCH", body: Record<string, unknown>): Promise<string | null> {
    if (!(await saveNow())) return "Save failed, so nothing was changed. Try again.";
    const res = await fetch(`/api/studio/${project.id}/overlay`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const data = (await res?.json().catch(() => null)) as { project?: StudioProject; error?: string } | null;
    if (!res?.ok || !data?.project) return data?.error ?? "Couldn't reach the server. Try again.";
    const overlays = data.project.timeline.overlays;
    setTl((prev) => ({ ...prev, overlays }));
    if (method === "POST") setSel({ k: "o", i: overlays.length - 1 });
    return null;
  }

  async function uploadAudio(file: File): Promise<string | null> {
    const body = new FormData();
    body.append("file", file);
    const res = await fetch("/api/uploads?kind=audio", { method: "POST", body }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { asset?: AssetView; error?: string } | undefined;
    if (!res?.ok || !data?.asset) return data?.error ?? "The audio couldn't be uploaded";
    const a = data.asset;
    setUploadedAudio((u) => [{ id: a.id, url: a.url, label: file.name.replace(/\.[^.]+$/, "") || "Upload", durationS: a.durationS ?? null }, ...u]);
    return null;
  }

  /** A voice-over made from a script, placed at the playhead; it plays once it's made. */
  async function makeVoice(body: { text: string; voiceModelId: string; voice: string }): Promise<string | null> {
    if (!(await saveNow())) return "Save failed, so nothing was made. Try again.";
    const start = snapToFrame(tRef.current >= total - 1 / FPS ? 0 : tRef.current);
    const res = await fetch(`/api/studio/${project.id}/voice`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, start }) }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { project?: StudioProject; generation?: GenerationView; error?: string } | undefined;
    if (!res?.ok || !data?.project || !data.generation) return data?.error ?? "Couldn't start the voice. Check your connection.";
    addGen(data.generation);
    setTl(data.project.timeline);
    setSel({ k: "a", i: data.project.timeline.sounds.length - 1 });
    setModal(null);
    return null;
  }

  async function makeMusic(body: MusicBody): Promise<string | null> {
    if (!(await saveNow())) return "Save failed, so nothing was made. Try again.";
    const startS = snapToFrame(tRef.current >= total - 1 / FPS ? 0 : tRef.current);
    const res = await fetch(`/api/studio/${project.id}/music`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, startS }) }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { project?: StudioProject; generation?: GenerationView; error?: string } | undefined;
    if (!res?.ok || !data?.project || !data.generation) return data?.error ?? "Couldn't start the music. Check your connection.";
    addGen(data.generation);
    setTl(data.project.timeline);
    setSel({ k: "a", i: data.project.timeline.sounds.length - 1 });
    setModal(null);
    return null;
  }

  async function upload(file: File) {
    const body = new FormData();
    body.append("file", file);
    const res = await fetch("/api/uploads", { method: "POST", body }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { asset?: AssetView; error?: string } | undefined;
    if (!res?.ok || !data?.asset) {
      setNote(data?.error ?? "The image couldn't be uploaded");
      return;
    }
    const a = data.asset;
    setUploaded((u) => [{ id: a.id, type: "image", url: a.url, label: file.name.replace(/\.[^.]+$/, "") || "Upload", durationS: null, width: a.width ?? null, height: a.height ?? null }, ...u]);
  }

  /** Storyboard: animate image scene i into a clip that starts on its image. */
  async function animate(i: number, body: { modelId: string; prompt: string; duration: number; resolution: string | null; generateAudio: boolean }): Promise<string | null> {
    if (!(await saveNow())) return "Save failed, so nothing was generated. Try again.";
    const res = await fetch(`/api/studio/${project.id}/animate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ index: i, ...body }) }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { project?: StudioProject; generation?: GenerationView; error?: string } | undefined;
    if (!res?.ok || !data?.project || !data.generation) return data?.error ?? "Couldn't start the clip. Check your connection.";
    addGen(data.generation);
    setTl(data.project.timeline);
    return null;
  }

  /** `carousel`: one clip per scene (a video carousel's slides) instead of one video. */
  async function render(carousel = false) {
    setRenderError(null);
    setRenderBusy(true);
    setPlaying(false);
    if (!(await saveNow())) {
      setRenderBusy(false);
      setRenderError("Save failed, so nothing was rendered. Try again.");
      return;
    }
    const res = await postGeneration(`/api/studio/${project.id}/render`, carousel ? { carousel: true } : undefined);
    setRenderBusy(false);
    if (!res.ok) return setRenderError(res.error);
    setRenderedAs(carousel ? "carousel" : "video");
    setRendering(true);
  }

  async function deleteProject() {
    if (!window.confirm(`Delete “${name}”? Its renders stay in the library.`)) return;
    window.clearTimeout(timer.current);
    const res = await fetch(`/api/studio/${project.id}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) router.push("/studio");
    else setNote("Couldn't delete the project");
  }

  // ---------- Keys: Space play/pause, ←/→ a frame (Shift: 10), S split, ⌘/Ctrl+Z undo (Shift: redo), Delete removes the scene, Esc closes the picker ----------
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keys.current = (e: KeyboardEvent) => {
      const z = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (z === "z" || (z === "y" && e.ctrlKey)) && !modal) {
        // In a text box, undo is the browser's own.
        if (e.target instanceof HTMLElement && e.target.closest("textarea, [contenteditable=true], input:not([type=range], [type=checkbox], [type=color])")) return;
        e.preventDefault();
        if (z === "y" || e.shiftKey) redo();
        else undo();
        return;
      }
      if (isTyping(e.target)) return;
      if (modal) {
        if (e.key === "Escape") setModal(null);
        return;
      }
      const del = (e.key === "Delete" || e.key === "Backspace") && ((sel?.k === "s" && sel.i < tl.scenes.length) || (sel?.k === "a" && sel.i < tl.sounds.length) || (sel?.k === "o" && sel.i < tl.overlays.length));
      const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
      if ((e.key === "d" || e.key === "D") && plain) {
        e.preventDefault();
        return toggleDock();
      }
      if ((e.key === "f" || e.key === "F") && plain) {
        e.preventDefault();
        return toggleFullscreen();
      }
      const handled = del || e.key === " " || e.key === "ArrowRight" || e.key === "ArrowLeft" || ((e.key === "s" || e.key === "S") && plain);
      if (!handled) return;
      e.preventDefault();
      // A focused button would also "click" on Space; let go of it so only the shortcut runs.
      if (e.target instanceof HTMLElement && e.target.closest("button")) e.target.blur();
      if (del) {
        if (sel.k === "a") removeSound(sel.i);
        else if (sel.k === "o") removeOverlay(sel.i);
        else remove(sel.i);
      }
      else if (e.key === " ") togglePlay();
      else if (e.key === "ArrowRight" || e.key === "ArrowLeft") stepFrames((e.key === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 10 : 1));
      else split();
    };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ---------- Timeline (to scale) ----------
  function onTrackDown(e: ReactPointerEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    if (target.closest("[data-add]")) return setModal({ step: "menu" });
    const tr = target.closest<HTMLElement>("[data-tr]");
    if (tr) return setSel({ k: "t", i: Number(tr.dataset.tr) });
    const rect = e.currentTarget.getBoundingClientRect();
    const ovEl = target.closest<HTMLElement>("[data-ov]");
    if (ovEl) {
      // Drag an overlay to move it; drag its edges to change when it starts or ends.
      const k = Number(ovEl.dataset.ov);
      const edge = target.closest<HTMLElement>("[data-ohandle]")?.dataset.ohandle;
      const o = tl.overlays[k];
      const x0 = e.clientX;
      setSel({ k: "o", i: k });
      setPlaying(false);
      const mv = (ev: PointerEvent) => {
        const dx = (ev.clientX - x0) / px;
        setTl((prev) => {
          const d = structuredClone(prev);
          const ov = d.overlays[k];
          if (!ov) return prev;
          if (edge === "r") ov.d = Math.min(MAX_SCENE_S, Math.max(0.5, snapToFrame(o.d + dx)));
          else if (edge === "l") {
            const delta = snapToFrame(Math.max(-o.start, Math.min(dx, o.d - 0.5)));
            ov.start = snapToFrame(o.start + delta);
            ov.d = Math.min(MAX_SCENE_S, snapToFrame(o.d - delta));
          } else ov.start = Math.max(0, snapToFrame(o.start + dx));
          return d;
        });
      };
      const up = () => {
        window.removeEventListener("pointermove", mv);
        window.removeEventListener("pointerup", up);
      };
      window.addEventListener("pointermove", mv);
      window.addEventListener("pointerup", up);
      return;
    }
    const sound = target.closest<HTMLElement>("[data-sound]");
    if (sound) {
      // Drag a sound to move it; drag its edges to trim it.
      const k = Number(sound.dataset.sound);
      const edge = target.closest<HTMLElement>("[data-shandle]")?.dataset.shandle;
      const o = tl.sounds[k];
      const max = o.assetId ? audioById.get(o.assetId)?.durationS : null;
      const x0 = e.clientX;
      setSel({ k: "a", i: k });
      setPlaying(false);
      let dragged = false;
      const mv = (ev: PointerEvent) => {
        // A click with a slightly unsteady hand isn't a drag.
        if (!dragged && Math.abs(ev.clientX - x0) < 3) return;
        dragged = true;
        const dx = (ev.clientX - x0) / px;
        setTl((prev) => {
          const d = structuredClone(prev);
          const so = d.sounds[k];
          if (!so) return prev;
          if (edge === "r") so.d = Math.max(0.1, snapToFrame(Math.min(o.d + dx, max != null ? max - o.inS : Infinity)));
          else if (edge === "l") {
            const delta = snapToFrame(Math.max(-o.inS, -o.start, Math.min(dx, o.d - 0.1)));
            so.inS = snapToFrame(o.inS + delta);
            so.start = snapToFrame(o.start + delta);
            so.d = Math.max(0.1, snapToFrame(o.d - delta));
          } else so.start = Math.max(0, snapToFrame(o.start + dx));
          return d;
        });
      };
      const up = () => {
        window.removeEventListener("pointermove", mv);
        window.removeEventListener("pointerup", up);
        // Just a click: the playhead goes there, ready to split, unless it's already placed inside this sound.
        const inside = tRef.current > o.start && tRef.current < o.start + o.d;
        if (!dragged && !edge && !inside) seek((x0 - rect.left) / px);
      };
      window.addEventListener("pointermove", mv);
      window.addEventListener("pointerup", up);
      return;
    }
    const handle = target.closest<HTMLElement>("[data-handle]");
    if (handle) {
      const i = Number(handle.dataset.i);
      const edge = handle.dataset.handle;
      const o = tl.scenes[i];
      const x0 = e.clientX;
      setSel({ k: "s", i });
      setPlaying(false);
      const mv = (ev: PointerEvent) => {
        const dx = (ev.clientX - x0) / px;
        setTl((prev) => {
          const d = structuredClone(prev);
          const s = d.scenes[i];
          if (!s) return prev;
          if (edge === "r") s.d = clampLen(o.d + dx);
          else if (s.type === "video" && o.type === "video") {
            // Trimming the start of a clip starts it later in the source.
            const delta = snapToFrame(Math.max(-o.inS, Math.min(dx, o.d - MIN_SCENE_S)));
            s.inS = snapToFrame(o.inS + delta);
            s.d = clampLen(o.d - delta);
          } else s.d = clampLen(o.d - dx);
          return d;
        });
      };
      const up = () => {
        window.removeEventListener("pointermove", mv);
        window.removeEventListener("pointerup", up);
      };
      window.addEventListener("pointermove", mv);
      window.addEventListener("pointerup", up);
      return;
    }
    const block = target.closest<HTMLElement>("[data-scene]");
    if (block) setSel({ k: "s", i: Number(block.dataset.scene) });
    setPlaying(false);
    const scrub = (ev: { clientX: number }) => seek((ev.clientX - rect.left) / px);
    scrub(e);
    const up = () => {
      window.removeEventListener("pointermove", scrub);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", scrub);
    window.addEventListener("pointerup", up);
  }

  const major = [0.5, 1, 2, 5, 10, 15, 30, 60].find((s) => s * px >= 70) ?? 60;
  const minor = px / FPS >= 6 ? 1 / FPS : major / (major * px >= 200 ? 5 : 2);
  const ticks: { x: number; kind: "major" | "whole" | "minor"; label?: string }[] = [];
  const tickCount = Math.min(5000, Math.floor(total / minor + 1e-6));
  for (let k = 0; k <= tickCount; k++) {
    const s = k * minor;
    const isMajor = Math.abs(s / major - Math.round(s / major)) < 1e-6;
    const whole = Math.abs(s - Math.round(s)) < 1e-6;
    ticks.push({ x: s * px, kind: isMajor ? "major" : whole ? "whole" : "minor", label: isMajor ? (major < 1 ? s.toFixed(1) : String(Math.round(s))) + "s" : undefined });
  }

  // ---------- Preview ----------
  // The preview fills the screen (F, or the button by the controls); Esc or F again leaves.
  const stage = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  // While playing, the player bar and the corner buttons hide once the mouse rests.
  const { idle, wake } = useIdle(playing);
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement !== null && document.fullscreenElement === stage.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stage.current?.requestFullscreen().catch(() => {});
  }
  const current = tl.scenes.length ? sceneAt(tl, shownT) : -1;
  const nextIn = current >= 0 && current + 1 < tl.scenes.length && overlap(tl, current) > 0 && shownT >= starts[current + 1] ? current + 1 : -1;
  const nextOpacity = nextIn >= 0 ? Math.min(1, (shownT - starts[nextIn]) / overlap(tl, current)) : 0;
  const s = sel?.k === "s" ? tl.scenes[sel.i] : undefined;
  const tr = sel?.k === "t" ? tl.transitions[sel.i] : undefined;
  const so = sel?.k === "a" ? tl.sounds[sel.i] : undefined;
  const ov = sel?.k === "o" ? tl.overlays[sel.i] : undefined;
  const soGen = so?.generationId && !so.assetId ? genById.get(so.generationId) : undefined;
  const sMedia = s ? itemOf(s) : undefined;
  // What the footer says about the selection, when there's something to say.
  const sGen = s?.type === "gen" ? genById.get(s.generationId) : undefined;
  const footNote = ((): { text: string; tone: string } | null => {
    if (s?.type === "gen") {
      if (sGen?.status === "failed")
        return { tone: "text-danger", text: `Couldn't be generated: ${sGen.error ?? "it failed"}. ${s.startAssetId ? "In the storyboard, go back to the image and try again." : "Remove it, or pick the transition and generate again."}` };
      return { tone: "text-ink-muted", text: s.startAssetId ? "Being animated from its storyboard image. It appears here when it's done." : "Being generated from the last frame before it and the first frame after it. It appears here when it's done." };
    }
    if (s?.type === "video" && sMedia?.durationS != null && s.inS + s.d > sMedia.durationS) return { tone: "text-warning", text: `The clip is ${sMedia.durationS} s long; its last frame holds after that.` };
    if (so && !so.assetId)
      return soGen?.status === "failed"
        ? { tone: "text-danger", text: `It couldn't be made: ${soGen.error ?? "it failed"}. Remove it and try again.` }
        : { tone: "text-ink-muted", text: "It's being made. It plays here when it's done." };
    if (so && so.start >= total) return { tone: "text-warning", text: "It starts after the video ends, so it won't be heard." };
    if (ov && ov.start >= total) return { tone: "text-warning", text: "It starts after the video ends, so it won't be seen." };
    const credit = so?.assetId ? audioById.get(so.assetId)?.credit : undefined;
    if (credit) return { tone: "text-ink-muted", text: `Publish this credit with the video: ${credit}` };
    return null;
  })();

  // Clips and sounds are downloaded whole once and played from the browser's copy, starting
  // with the scene at the playhead, so playback doesn't wait on the network at each scene.
  const firstUp = Math.max(0, current);
  const clipUrls = [
    ...[...tl.scenes.slice(firstUp), ...tl.scenes.slice(0, firstUp)].flatMap((sc) => {
      const m = sc.type === "video" ? itemOf(sc) : undefined;
      return m ? [m.url] : [];
    }),
    ...tl.sounds.flatMap((x) => {
      const a = x.assetId ? audioById.get(x.assetId) : undefined;
      return a ? [a.url] : [];
    }),
  ];
  const localUrl = useClipCache([...new Set(clipUrls)]);
  const playable = (m: MediaItem | undefined) => (m && m.type === "video" ? { ...m, url: localUrl(m.url) } : m);

  // Each file's loudness, for the shapes and decibels on the timeline, and all of it at the playhead.
  const loudnessOf = useLoudness([...new Set(clipUrls)].map((url) => ({ url, local: localUrl(url) })));
  const loudnessOfSound = (x: Sound) => {
    const a = x.assetId ? audioById.get(x.assetId) : undefined;
    return a ? loudnessOf(a.url) : undefined;
  };
  const atPlayhead = (() => {
    let sum = 0;
    for (const i of [current, nextIn]) {
      const sc = tl.scenes[i];
      const m = sc?.type === "video" ? itemOf(sc) : undefined;
      if (sc?.type !== "video" || !m) continue;
      const blend = nextIn < 0 ? 1 : i === nextIn ? nextOpacity : 1 - nextOpacity;
      sum += loudnessAt(loudnessOf(m.url), sc.inS + shownT - starts[i]) * (clipVolume(sc) * blend) ** 2;
    }
    for (const x of tl.sounds) {
      const at = shownT - x.start;
      if (at < 0 || at >= x.d) continue;
      const fade = Math.min(1, x.fadeIn > 0 ? at / x.fadeIn : 1, x.fadeOut > 0 ? (x.d - at) / x.fadeOut : 1);
      sum += loudnessAt(loudnessOfSound(x), x.inS + at) * (x.volume * laneLevelAt(lanes[x.kind], shownT) * fade) ** 2;
    }
    return sum;
  })();

  // Wide screens: the editor is exactly as tall as the window. Every bar keeps its size and the
  // preview takes what's left, at the video's own shape. Narrower ones scroll.
  return (
    <div className="space-y-4 lg:flex lg:h-full lg:flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <IconLink href="/studio" icon="back" label="All Studio videos" tip="bottom" variant="ghost" />
        <input
          value={name}
          onChange={(e) => setName(e.target.value.slice(0, 80))}
          aria-label="Video name"
          className="min-w-0 flex-1 rounded-control border border-transparent bg-transparent px-2 py-1 text-title font-semibold text-ink outline-none transition-colors hover:border-line-strong focus:border-line-focus"
        />
        <span className={`inline-flex items-center gap-1.5 text-caption ${save.state === "error" ? "text-danger" : "text-ink-faint"}`} role="status">
          <span aria-hidden="true" className={`size-1.5 rounded-full ${save.state === "error" ? "bg-danger" : save.state === "saving" ? "animate-pulse bg-warning" : "bg-success"}`} />
          {save.state === "saving" ? "Saving…" : save.state === "error" ? save.error : "Saved"}
        </span>
        <Select value={tl.ratio} onChange={(e) => apply((d) => void (d.ratio = e.target.value as Timeline["ratio"]))} aria-label="Shape" className="w-24">
          {RATIOS.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </Select>
        <Select value={tl.resolution} onChange={(e) => apply((d) => void (d.resolution = e.target.value as Timeline["resolution"]))} aria-label="Resolution" className="w-24">
          {RESOLUTIONS.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </Select>
        <PrivateToggle kind="studio" id={project.id} isPrivate={project.isPrivate} variant="ghost" />
        <UiButton icon="trash" label="Delete this project" tip="bottom" variant="danger" onClick={deleteProject} />
        <UiButton
          icon="render"
          label={renderBusy ? "Starting the render…" : "Render"}
          tip="bottom"
          variant="flare"
          busy={renderBusy}
          aria-haspopup="listbox"
          aria-expanded={Boolean(renderMenu)}
          onClick={(e) => setRenderMenu(renderMenu ? null : e.currentTarget)}
          disabled={renderBusy || !tl.scenes.length}
        />
        {renderMenu && (
          <Menu
            anchor={renderMenu}
            dir="down"
            title="Render"
            onClose={() => setRenderMenu(null)}
            items={[
              { key: "single", label: "Render as single video", note: "one video", onSelect: () => void render() },
              {
                key: "carousel",
                label: "Render as video carousel",
                note: tl.scenes.length > MAX_CAROUSEL_CLIPS ? `up to ${MAX_CAROUSEL_CLIPS} scenes` : `${tl.scenes.length} clip${tl.scenes.length === 1 ? "" : "s"}, one per scene`,
                onSelect: () =>
                  tl.scenes.length > MAX_CAROUSEL_CLIPS
                    ? setRenderError(`A video carousel takes up to ${MAX_CAROUSEL_CLIPS} clips (one per scene), and this project has ${tl.scenes.length} scenes. Join or remove some first.`)
                    : void render(true),
              },
            ]}
          />
        )}
        <ChatToggle />
      </div>
      {rendering && (
        <p role="status" className="flex shrink-0 flex-wrap items-center gap-x-2 rounded-control border border-line bg-surface-2/70 px-3.5 py-2.5 text-body text-ink-soft">
          {renderedAs === "carousel"
            ? `Rendering ${tl.scenes.length} clips, one per scene, in order. They show together in All work under Rendered videos when they're done: link this project to an episode to post them as an Instagram carousel.`
            : "Rendering started. It shows in All work under Rendered videos when it's done."}
          <Link href="/?type=render" className="font-medium text-brand-mist underline-offset-2 hover:underline">
            Rendered videos
          </Link>
        </p>
      )}
      {renderError && (
        <p role="alert" className="shrink-0 rounded-control border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-body text-danger">
          {renderError}
        </p>
      )}

      <div className="min-w-0 space-y-3 lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
          {/* Preview */}
          <div
            ref={stage}
            className={full ? "flex items-center justify-center bg-black [container-type:size]" : "lg:flex lg:min-h-36 lg:flex-1 lg:items-center lg:justify-center lg:[container-type:size]"}
            // Fullscreen has no controls: a click plays or pauses.
            onClick={full ? (e) => (!(e.target as HTMLElement).closest("button, input") ? togglePlay() : undefined) : undefined}
          >
          <div
            className={
              full
                ? cn("group/pv relative w-[min(100cqw,100cqh*var(--shape))] overflow-hidden bg-canvas", idle && "cursor-none")
                : "group/pv relative mx-auto w-full max-w-[calc(44vh*var(--shape))] overflow-hidden rounded-card border border-line bg-canvas shadow-card lg:mx-0 lg:w-[min(100cqw,100cqh*var(--shape))] lg:max-w-none"
            }
            style={{ "--shape": W / H, aspectRatio: `${W} / ${H}`, containerType: "size" } as CSSProperties}
            onPointerMove={wake}
          >
            {current < 0 ? (
              <button type="button" onClick={() => setModal({ step: "menu" })} className="bg-dots absolute inset-0 flex flex-col items-center justify-center gap-3 text-ink-muted transition-colors hover:text-ink">
                <span className="glass-2 flex size-14 items-center justify-center rounded-full">
                  <Icon name="plus" className="size-6" />
                </span>
                <span className="text-body">Add your first screen</span>
              </button>
            ) : (
              <>
                {/* The scene showing, the next one fading in during a transition, and the next one
                    loaded and waiting (unseen) shortly before it starts, so it's ready on time. */}
                {[current, nextIn >= 0 ? nextIn : current + 1 < tl.scenes.length && starts[current + 1] - shownT < 1.5 ? current + 1 : -1].map((i, layer) =>
                  i < 0 ? null : (
                    <div key={tl.scenes[i].id} className="absolute inset-0" style={{ opacity: layer === 0 ? 1 : i === nextIn ? nextOpacity : 0 }}>
                      <SceneLayer scene={tl.scenes[i]} gen={genOf(tl.scenes[i])} item={playable(itemOf(tl.scenes[i]))} local={shownT - starts[i]} playing={playing && (layer === 0 || i === nextIn)} volume={layer === 0 || i === nextIn ? clipVolume(tl.scenes[i]) : 0} />
                    </div>
                  ),
                )}
                {tl.overlays.map((x) => (shownT >= x.start - 1 && shownT < x.start + x.d && x.start < total ? <OverlayLayer key={x.id} overlay={x} local={shownT - x.start} width={W} height={H} /> : null))}
                {full || !dock ? (
                  // With the dock hidden or in fullscreen: a small player bar at the bottom.
                  <div className={cn("glass-2 absolute inset-x-3 bottom-3 flex items-center gap-2.5 rounded-full py-1 pr-3.5 pl-1 transition-opacity duration-300", idle && "pointer-events-none opacity-0")}>
                    <UiButton icon={playing ? "pause" : "play"} label={playing ? "Pause (Space)" : "Play (Space)"} variant="primary" size="sm" onClick={togglePlay} />
                    <Slider min={0} max={Math.max(total, 1 / FPS)} step={1 / FPS} value={shownT} onChange={(e) => seek(Number(e.target.value))} aria-label="Playhead" aria-valuetext={timecode(shownT)} className="flex-1" />
                    <span className="font-mono text-caption whitespace-nowrap text-ink tabular-nums">
                      {timecode(shownT)} / {timecode(total)}
                    </span>
                  </div>
                ) : (
                  <span className="glass-2 absolute right-3 bottom-3 rounded-full px-2.5 py-0.5 font-mono text-caption text-ink tabular-nums">{timecode(shownT)}</span>
                )}
                {/* Fullscreen and the dock, in the preview's corner (they show on hover). */}
                <div className={cn("absolute top-3 right-3 flex items-center gap-1 opacity-0 transition-opacity duration-300", idle ? "pointer-events-none" : "group-hover/pv:opacity-100 focus-within:opacity-100")}>
                  {!full && (
                    <UiButton icon={dock ? "chevronDown" : "chevronUp"} label={dock ? "Hide the timeline and controls (D)" : "Show the timeline and controls (D)"} tip="bottom" variant="glass" size="sm" onClick={toggleDock} />
                  )}
                  <UiButton icon={full ? "shrink" : "expand"} label={full ? "Exit fullscreen (F or Esc)" : "Fullscreen preview (F)"} tip="end" variant="glass" size="sm" onClick={toggleFullscreen} />
                </div>
                {tl.sounds.map((x) => {
                  const a = x.assetId ? audioById.get(x.assetId) : undefined;
                  return a && x.start < total ? <SoundPlayer key={x.id} sound={x} url={localUrl(a.url)} t={shownT} playing={playing} end={total} lane={laneLevelAt(lanes[x.kind], shownT)} /> : null;
                })}
              </>
            )}
          </div>
          </div>

          {/* The dock (controls, timeline and the footer) can be hidden to see the preview larger. */}
          {dock && (
          <>
          {/* Controls */}
          <div className="glass-2 flex shrink-0 items-center justify-between gap-2 overflow-x-auto rounded-panel p-1 [scrollbar-width:none]">
            <div className="flex shrink-0 items-center gap-2 pr-1">
              <UiButton icon={playing ? "pause" : "play"} label={playing ? "Pause (Space)" : "Play (Space)"} variant="primary" size="sm" onClick={togglePlay} disabled={!tl.scenes.length} />
              <span className="font-mono text-caption whitespace-nowrap text-ink tabular-nums">
                {timecode(shownT)} / {timecode(total)}
              </span>
              {current >= 0 && (
                <span className="hidden text-micro whitespace-nowrap text-ink-faint 2xl:inline">
                  scene {current + 1}, frame {Math.round((shownT - starts[current]) * FPS)}
                </span>
              )}
              {clipUrls.length > 0 && <LoudnessMeter meanSquare={atPlayhead} />}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {view === "time" && (
                <div className="flex items-center gap-0.5 rounded-full bg-surface-1/60 p-0.5">
                  <UiButton icon="zoomOut" label="Zoom out" variant="ghost" size="sm" onClick={() => setZoom(px / 1.4)} />
                  <span className="flex w-16">
                    <Slider min={8} max={400} step={1} value={Math.round(px)} onChange={(e) => setZoom(Number(e.target.value))} aria-label="Zoom" />
                  </span>
                  <UiButton icon="zoomIn" label="Zoom in" variant="ghost" size="sm" onClick={() => setZoom(px * 1.4)} />
                  <UiButton icon="fit" label="Fit to width" variant="ghost" size="sm" onClick={fit} disabled={!total} />
                </div>
              )}
              <div className="flex items-center gap-0.5">
                <UiButton icon="undo" label="Undo (⌘Z)" variant="ghost" size="sm" onClick={undo} disabled={!history.past.length} />
                <UiButton icon="redo" label="Redo (⇧⌘Z)" variant="ghost" size="sm" onClick={redo} disabled={!history.future.length} />
                <UiButton icon="music" label="Add a voice-over, music or a sound effect at the playhead" variant="ghost" size="sm" onClick={() => setModal({ step: "sound" })} />
                <UiButton icon="list" label="Sound tracks: add, rename or remove" variant="ghost" size="sm" onClick={() => setModal({ step: "tracks" })} />
                <UiButton icon="layers" label="Add animated text or graphics over the video at the playhead" variant="ghost" size="sm" onClick={() => setModal({ step: "overlay" })} disabled={tl.overlays.length >= MAX_OVERLAYS} />
                <UiButton icon="cut" label="Split at playhead (S)" variant="ghost" size="sm" onClick={split} disabled={!tl.scenes.length} />
              </div>
              <div role="group" aria-label="View" className="flex items-center gap-1 rounded-full bg-surface-1/60 p-0.5">
                <UiButton icon="grid" label="Scenes view" size="sm" variant={view === "cards" ? "primary" : "ghost"} onClick={() => setView("cards")} />
                <UiButton icon="timeline" label="Timeline view" size="sm" variant={view === "time" ? "primary" : "ghost"} onClick={() => setView("time")} />
                <UiButton icon="board" label="Storyboard view" tip="end" size="sm" variant={view === "board" ? "primary" : "ghost"} onClick={() => setView("board")} />
              </div>
            </div>
          </div>
          {note && <p className="shrink-0 rounded-control border border-warning/25 bg-warning-soft px-3 py-2 text-caption text-warning">{note}</p>}

          {/* Timeline or scene cards */}
          {view === "time" ? (
            <div ref={scroller} className="relative max-h-[40vh] shrink-0 overflow-auto rounded-card border border-line bg-surface-1 px-2 pt-1 shadow-card select-none">
              <div className="relative shrink-0 cursor-text" style={{ height: overlayTop + 22, width: Math.max(total, soundEnd, overlayEnd) * px + 70 }} onPointerDown={onTrackDown}>
                {rows.map((lane, n) => (
                  <div key={lane.key} className="pointer-events-none absolute right-0 left-0 h-[18px] rounded-chip bg-surface-2/80" style={{ top: FIRST_LANE_TOP + LANE_STEP * n }}>
                    <span className="sticky left-0 px-1 text-micro leading-[18px] text-ink-faint">{lane.name}</span>
                  </div>
                ))}
                <div className="pointer-events-none absolute right-0 left-0 h-[18px] rounded-chip bg-surface-2/80" style={{ top: overlayTop }}>
                  <span className="sticky left-0 px-1 text-micro leading-[18px] text-ink-faint">Overlays</span>
                </div>
                {tl.overlays.map((x, k) => {
                  const on = sel?.k === "o" && sel.i === k;
                  return (
                    <div
                      key={x.id}
                      data-ov={k}
                      title={x.prompt}
                      className={`absolute flex h-[18px] cursor-grab items-center overflow-hidden rounded-chip ${on ? "z-20 ring-2 ring-accent" : "z-10 ring-1 ring-canvas/60"} ${x.start >= total ? "opacity-40" : ""}`}
                      style={{ top: overlayTop, left: x.start * px, width: Math.max(6, x.d * px - 1), background: OVERLAY_COLOR }}
                    >
                      <Icon name="layers" className="ml-2 size-3 shrink-0 text-ink-soft" />
                      <span className="truncate px-1.5 text-micro text-ink-soft">{x.name}</span>
                      <span data-ohandle="l" title="Drag to change when it starts" className={`absolute inset-y-0 left-0 w-1.5 cursor-ew-resize ${on ? "bg-ink/80" : "bg-ink/25"}`} />
                      <span data-ohandle="r" title="Drag to make shorter or longer" className={`absolute inset-y-0 right-0 w-1.5 cursor-ew-resize ${on ? "bg-ink/80" : "bg-ink/25"}`} />
                    </div>
                  );
                })}
                {tl.sounds.map((x, k) => {
                  const on = sel?.k === "a" && sel.i === k;
                  const g = x.generationId && !x.assetId ? genById.get(x.generationId) : undefined;
                  return (
                    <div
                      key={x.id}
                      data-sound={k}
                      title={x.name}
                      className={`absolute flex h-[18px] cursor-grab items-center overflow-hidden rounded-chip ${on ? "z-20 ring-2 ring-accent" : "z-10 ring-1 ring-canvas/60"} ${x.start >= total ? "opacity-40" : ""}`}
                      style={{ top: laneTop(x), left: x.start * px, width: Math.max(6, x.d * px - 1), background: x.assetId ? SOUND_COLOR[x.kind] : STRIPES }}
                    >
                      <SoundShape
                        loudness={loudnessOfSound(x)}
                        inS={x.inS}
                        d={x.d}
                        gain={x.volume}
                        lane={lanes[x.kind]}
                        at={x.start}
                        fadeIn={x.fadeIn}
                        fadeOut={x.fadeOut}
                        className="h-full text-ink/30"
                        label={x.d * px > 90}
                      />
                      <Icon name={SOUND_ICON[x.kind]} className="relative ml-2 size-3 shrink-0 text-ink-soft" />
                      <span className="relative truncate pr-16 pl-1.5 text-micro text-ink-soft">{x.assetId ? x.name : g?.status === "failed" ? `${SOUND_LABEL[x.kind]} failed` : x.kind === "music" ? "Making the music…" : "Making the voice…"}</span>
                      <span data-shandle="l" title="Drag to trim the start" className={`absolute inset-y-0 left-0 w-1.5 cursor-ew-resize ${on ? "bg-ink/80" : "bg-ink/25"}`} />
                      <span data-shandle="r" title="Drag to make shorter or longer" className={`absolute inset-y-0 right-0 w-1.5 cursor-ew-resize ${on ? "bg-ink/80" : "bg-ink/25"}`} />
                    </div>
                  );
                })}
                {ticks.map((k, n) => (
                  <div key={n} className="pointer-events-none absolute border-l border-line-strong" style={{ left: k.x, top: k.kind === "major" ? 4 : k.kind === "whole" ? 9 : 11, height: k.kind === "major" ? 10 : k.kind === "whole" ? 5 : 3 }}>
                    {k.label && <span className="absolute -top-0.5 left-1 text-micro text-ink-faint">{k.label}</span>}
                  </div>
                ))}
                {tl.scenes.map((sc, i) => {
                  // Scenes overlap during a transition; each block is drawn up to the middle of the
                  // transition on either side, so neighbours meet there instead of covering each other.
                  const oIn = i > 0 ? overlap(tl, i - 1) : 0;
                  const oOut = i < tl.transitions.length ? overlap(tl, i) : 0;
                  const left = (starts[i] + oIn / 2) * px;
                  const w = (sc.d - oIn / 2 - oOut / 2) * px;
                  const clip = itemOf(sc);
                  const img = thumb(clip);
                  const on = sel?.k === "s" && sel.i === i;
                  const bg: CSSProperties =
                    sc.type === "gen"
                      ? { background: STRIPES }
                      : sc.type === "color" || sc.type === "text"
                      ? { background: sc.color }
                      : img
                        ? { backgroundColor: "var(--color-surface-3)", backgroundImage: `url("${img}")`, backgroundSize: "auto 100%", backgroundRepeat: "repeat-x" }
                        : { background: VIDEO_COLOR };
                  return (
                    <div key={sc.id}>
                      <div
                        data-scene={i}
                        title={sc.name}
                        className={`absolute top-[16px] flex h-[40px] items-center overflow-hidden rounded-control shadow-card ${on ? "ring-2 ring-accent" : "ring-1 ring-canvas/60"}`}
                        style={{ left, width: Math.max(4, w - 1), zIndex: on ? 20 : i + 1, ...bg }}
                      >
                        {sc.type === "video" && clip && (
                          <SoundShape loudness={loudnessOf(clip.url)} inS={sc.inS + oIn / 2} d={sc.d - oIn / 2 - oOut / 2} gain={clipVolume(sc)} className="h-5 bg-canvas/45 text-brand-mist/90" label={w > 64} />
                        )}
                        {sc.type === "text" && (
                          <span className="truncate px-3 text-caption" style={{ color: sc.textColor }}>
                            {sc.text}
                          </span>
                        )}
                        {!img && (sc.type === "video" || sc.type === "image") && <span className="px-3 text-caption text-ink-soft">Missing</span>}
                        {sc.type === "gen" && <span className="truncate px-3 text-caption text-ink-soft">{genLabel(genById.get(sc.generationId), Boolean(sc.startAssetId))}</span>}
                        <span data-handle="l" data-i={i} title="Drag to trim the start" className={`absolute inset-y-0 left-0 w-2 cursor-ew-resize ${on ? "bg-ink/80" : "bg-ink/25"}`} />
                        <span data-handle="r" data-i={i} title="Drag to make shorter or longer" className={`absolute inset-y-0 right-0 w-2 cursor-ew-resize ${on ? "bg-ink/80" : "bg-ink/25"}`} />
                      </div>
                      <div className="pointer-events-none absolute top-[57px] truncate text-micro text-ink-muted" style={{ left: left + 2, width: Math.max(0, w - 6) }}>
                        {i + 1}. {sc.name} · {sc.d.toFixed(1)}s
                      </div>
                    </div>
                  );
                })}
                {tl.transitions.map((x, i) => {
                  const o = overlap(tl, i);
                  const cx = (starts[i + 1] + o / 2) * px;
                  const on = sel?.k === "t" && sel.i === i;
                  // The tooltip classes set `relative`, so the positioning lives on an outer wrapper.
                  return (
                    <div key={`t${i}`}>
                      {o > 0 && (
                        // How long the transition lasts: both scenes play during this span.
                        <div
                          className={`pointer-events-none absolute top-[16px] z-[25] h-[40px] border-x border-dashed ${on ? "border-accent-strong bg-accent-soft" : "border-ink-muted bg-ink/10"}`}
                          style={{ left: starts[i + 1] * px, width: o * px }}
                        />
                      )}
                    <div className="absolute top-[24px] z-30 w-7" style={{ left: cx - 14 }}>
                      <div
                        data-tr={i}
                        data-tip={`${x.name}${o ? ` · ${o.toFixed(1)}s` : ""}`}
                        className={`${tipAt("top")} block cursor-pointer rounded-chip ${on ? "ring-2 ring-accent" : "ring-1 ring-canvas"}`}
                      >
                        <TransitionIcon name={x.name} width={28} />
                      </div>
                    </div>
                    </div>
                  );
                })}
                <button
                  type="button"
                  data-add
                  aria-label="Add a screen"
                  title="Add a screen"
                  className="absolute top-[16px] flex h-[40px] w-10 items-center justify-center rounded-control border border-dashed border-line-strong text-ink-muted hover:bg-surface-3 hover:text-ink"
                  style={{ left: total * px + 10 }}
                >
                  <Icon name="plus" className="size-5" />
                </button>
                <div className="pointer-events-none absolute top-[10px] bottom-1 z-40 w-0.5 -translate-x-1/2 bg-accent shadow-glow" style={{ left: shownT * px }}>
                  <span className="absolute -top-1.5 -left-1 size-2.5 rounded-full bg-accent-strong shadow-glow" />
                </div>
              </div>
            </div>
          ) : view === "board" ? (
            <Storyboard
              tl={tl}
              itemOf={itemOf}
              genById={genById}
              sel={sel?.k === "s" ? sel.i : null}
              models={animateModels}
              onSelect={(i) => {
                setSel({ k: "s", i });
                seek(starts[i]);
              }}
              onPrompt={(i, text) => apply((d) => void (d.scenes[i] = { ...d.scenes[i], prompt: text || undefined }))}
              onAnimate={animate}
              onBackToImage={(i) =>
                apply((d) => {
                  const g = d.scenes[i];
                  if (g?.type === "gen" && g.startAssetId)
                    d.scenes[i] = { id: g.id, type: "image", name: g.name, d: g.d, assetId: g.startAssetId, ...(g.prompt ? { prompt: g.prompt } : {}), ...(g.levels ? { levels: g.levels } : {}) };
                })
              }
              onAdd={() => setModal({ step: "pick", type: "image" })}
            />
          ) : (
            <div className="flex shrink-0 items-center gap-1 overflow-x-auto pb-1">
              {tl.scenes.map((sc, i) => {
                const img = thumb(itemOf(sc));
                const on = sel?.k === "s" && sel.i === i;
                return (
                  <div key={sc.id} className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setSel({ k: "s", i });
                        seek(starts[i]);
                      }}
                      className={`w-24 rounded-control border bg-surface-2 p-1 text-left transition-colors ${on ? "border-accent shadow-glow" : "border-line hover:border-accent/50"}`}
                    >
                      <span
                        className="flex h-12 items-center justify-center overflow-hidden rounded-chip bg-cover bg-center text-ink-soft"
                        style={sc.type === "gen" ? { background: STRIPES } : sc.type === "color" || sc.type === "text" ? { background: sc.color } : img ? { backgroundImage: `url("${img}")` } : { background: VIDEO_COLOR }}
                      >
                        {sc.type === "text" ? (
                          <span className="truncate px-1 text-micro" style={{ color: sc.textColor }}>
                            {sc.text}
                          </span>
                        ) : (
                          !img && <Icon name={TYPE_ICON[sc.type]} />
                        )}
                      </span>
                      <span className="mt-1 block truncate text-caption text-ink">
                        {i + 1}. {sc.name}
                      </span>
                      <span className="block font-mono text-micro text-ink-faint tabular-nums">{sc.d.toFixed(1)}s</span>
                    </button>
                    {i < tl.transitions.length && (
                      <button
                        type="button"
                        aria-label={tl.transitions[i].name}
                        data-tip={tl.transitions[i].name}
                        onClick={() => setSel({ k: "t", i })}
                        className={`${tipAt("top")} rounded-chip p-0.5 ${sel?.k === "t" && sel.i === i ? "ring-2 ring-accent" : ""}`}
                      >
                        <TransitionIcon name={tl.transitions[i].name} width={36} />
                      </button>
                    )}
                  </div>
                );
              })}
              <button
                type="button"
                onClick={() => setModal({ step: "menu" })}
                aria-label="Add a screen"
                data-tip="Add a screen"
                className={`${tipAt("top")} flex h-[86px] w-12 shrink-0 items-center justify-center rounded-control border border-dashed border-line-strong text-ink-muted hover:bg-surface-3 hover:text-ink`}
              >
                <Icon name="plus" className="size-5" />
              </button>
            </div>
          )}
          </>
          )}
      </div>

      {/* Footer, on screen while the dock is shown: the selection's settings and the levels on one line, which
          scrolls sideways where it doesn't fit. */}
      {dock && (
      <footer className="sticky bottom-0 z-[45] shrink-0 rounded-panel border border-line bg-surface-1/95 px-2 py-1 text-caption text-ink-muted shadow-float backdrop-blur-xl lg:static lg:shadow-none">
        {footNote && <p className={`px-0.5 pb-1 ${footNote.tone}`}>{footNote.text}</p>}
        <div className="flex items-center justify-between gap-3 overflow-x-auto [scrollbar-width:none]">
          {s && sel ? (
            <div role="group" aria-label={`Scene ${sel.i + 1} settings`} className={FOOTER_LINE}>
              <FooterTitle icon={TYPE_ICON[s.type]} title={`Scene ${sel.i + 1}`} hint={TYPE_LABEL[s.type]} at={starts[sel.i]} d={s.d} />
              <input value={s.name} onChange={(e) => update(sel.i, { name: e.target.value.slice(0, 80) })} aria-label="Scene name" title="Scene name" className={`w-20 ${MINI_FIELD}`} />
              <div role="group" aria-label="Length" className="flex shrink-0 items-center gap-0.5">
                <IconButton size="sm" icon="minus" label="Shorten by half a second" variant="ghost" onClick={() => setLength(sel.i, s.d - 0.5)} />
                <input
                  type="number"
                  min={MIN_SCENE_S}
                  max={MAX_SCENE_S}
                  step={0.1}
                  value={Number(s.d.toFixed(2))}
                  onChange={(e) => Number(e.target.value) > 0 && setLength(sel.i, Number(e.target.value))}
                  aria-label="Length in seconds"
                  title="Length in seconds"
                  className={`w-12 text-center ${MINI_FIELD}`}
                />
                <span>s</span>
                <IconButton size="sm" icon="plus" label="Lengthen by half a second" variant="ghost" onClick={() => setLength(sel.i, s.d + 0.5)} />
              </div>
              {s.type === "video" && (
                <Seconds word="from" label="Starts this far into the clip" value={s.inS} onChange={(v) => update(sel.i, { inS: snapToFrame(Math.max(0, v)) })} />
              )}
              {s.type === "image" && (
                <select value={s.effect ?? ""} onChange={(e) => update(sel.i, { effect: (e.target.value || undefined) as ImageEffect | undefined })} aria-label="Camera move" title="Camera move" className={MINI_FIELD}>
                  <option value="">Still</option>
                  {IMAGE_EFFECTS.map((e) => (
                    <option key={e}>{e}</option>
                  ))}
                </select>
              )}
              {s.type === "text" && <textarea value={s.text} onChange={(e) => update(sel.i, { text: e.target.value.slice(0, 200) })} rows={1} aria-label="Title" title="Title" className={`w-40 resize-none ${MINI_FIELD} py-1`} />}
              {(s.type === "color" || s.type === "text") && (
                <input type="color" value={s.color} onChange={(e) => update(sel.i, { color: e.target.value })} aria-label="Background color" title="Background color" className={SWATCH} />
              )}
              {s.type === "text" && <input type="color" value={s.textColor} onChange={(e) => update(sel.i, { textColor: e.target.value })} aria-label="Text color" title="Text color" className={SWATCH} />}
              <div className="flex shrink-0 items-center">
                <IconButton size="sm" icon="cut" label="Split at playhead (S)" variant="ghost" onClick={split} />
                {(s.type === "video" || s.type === "image") && (
                  <IconButton size="sm" icon="replace" label={`Replace the ${s.type}`} variant="ghost" onClick={() => setModal({ step: "pick", type: s.type as "video" | "image", replace: sel.i })} />
                )}
                <IconButton size="sm" icon="left" label="Move earlier" variant="ghost" onClick={() => move(sel.i, -1)} disabled={sel.i === 0} />
                <IconButton size="sm" icon="right" label="Move later" variant="ghost" onClick={() => move(sel.i, 1)} disabled={sel.i === tl.scenes.length - 1} />
                <IconButton size="sm" icon="copy" label="Duplicate" variant="ghost" onClick={() => duplicate(sel.i)} />
                <IconButton size="sm" icon="trash" label="Remove" variant="danger" onClick={() => remove(sel.i)} />
              </div>
            </div>
          ) : so && sel ? (
            <div role="group" aria-label={`${SOUND_LABEL[so.kind]} settings`} className={FOOTER_LINE}>
              <FooterTitle icon={SOUND_ICON[so.kind]} title={SOUND_LABEL[so.kind]} at={so.start} d={so.d} />
              <input value={so.name} onChange={(e) => updateSound(sel.i, { name: e.target.value.slice(0, 80) })} aria-label="Sound name" title="Sound name" className={`w-16 ${MINI_FIELD}`} />
              <Seconds word="at" label="Starts at" value={so.start} onChange={(v) => updateSound(sel.i, { start: snapToFrame(Math.max(0, v)) })} />
              <Seconds word="for" label="Length" min={0.1} value={so.d} onChange={(v) => v > 0 && updateSound(sel.i, { d: Math.max(0.1, snapToFrame(v)) })} />
              <Seconds word="from" label="Starts this far into the audio" value={so.inS} onChange={(v) => updateSound(sel.i, { inS: snapToFrame(Math.max(0, v)) })} />
              <Level icon="volume" label="This sound" value={so.volume} onChange={(volume) => updateSound(sel.i, { volume })} />
              <Seconds word="fade" label="Fade in" max={10} value={so.fadeIn} onChange={(v) => updateSound(sel.i, { fadeIn: Math.min(10, Math.max(0, v)) })} />
              <Seconds word="out" label="Fade out" max={10} value={so.fadeOut} onChange={(v) => updateSound(sel.i, { fadeOut: Math.min(10, Math.max(0, v)) })} />
              <div className="flex shrink-0 items-center">
                <IconButton size="sm" icon="cut" label="Split at playhead (S)" variant="ghost" onClick={split} />
                {/* An icon-sized menu: the footer has no room for the track's name. */}
                <span className="relative flex size-7 shrink-0 items-center justify-center rounded-full text-ink-soft focus-within:ring-2 focus-within:ring-accent hover:bg-surface-3 hover:text-ink">
                  <Icon name="list" className="size-4" />
                  <select
                    value={laneKeyOf(so, tl)}
                    onChange={(e) => {
                      const lane = rows.find((l) => l.key === e.target.value);
                      if (lane) updateSound(sel.i, { kind: lane.kind, trackId: lane.trackId });
                    }}
                    aria-label="Sound track"
                    title={`Move to another sound track (now on ${rows.find((l) => l.key === laneKeyOf(so, tl))?.name})`}
                    className="absolute inset-0 cursor-pointer opacity-0"
                  >
                    {rows.map((l) => (
                      <option key={l.key} value={l.key}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </span>
                <IconButton size="sm" icon="playhead" label="Start it at the playhead" variant="ghost" onClick={() => updateSound(sel.i, { start: snapToFrame(shownT) })} />
                <IconButton size="sm" icon="copy" label="Duplicate" variant="ghost" onClick={() => apply((d) => void d.sounds.splice(sel.i + 1, 0, { ...d.sounds[sel.i], id: newId(), start: snapToFrame(d.sounds[sel.i].start + d.sounds[sel.i].d) }))} disabled={tl.sounds.length >= MAX_SOUNDS} />
                <IconButton size="sm" icon="trash" label="Remove" variant="danger" onClick={() => removeSound(sel.i)} />
              </div>
            </div>
          ) : ov && sel ? (
            <div role="group" aria-label="Overlay settings" className={FOOTER_LINE}>
              <FooterTitle icon="layers" title="Overlay" at={ov.start} d={ov.d} />
              <input value={ov.name} onChange={(e) => updateOverlay(sel.i, { name: e.target.value.slice(0, 80) })} aria-label="Overlay name" title="Overlay name" className={`w-28 ${MINI_FIELD}`} />
              <Seconds word="at" label="Starts at" value={ov.start} onChange={(v) => updateOverlay(sel.i, { start: snapToFrame(Math.max(0, v)) })} />
              <Seconds word="for" label="Length (changing it? Ask Claude to retime it too)" min={0.5} max={MAX_SCENE_S} value={ov.d} onChange={(v) => v > 0 && updateOverlay(sel.i, { d: Math.min(MAX_SCENE_S, Math.max(0.5, snapToFrame(v))) })} />
              <div className="flex shrink-0 items-center">
                <IconButton size="sm" icon="playhead" label="Start it at the playhead" variant="ghost" onClick={() => updateOverlay(sel.i, { start: snapToFrame(shownT) })} />
                <IconButton size="sm" icon="copy" label="Duplicate" variant="ghost" onClick={() => apply((d) => void d.overlays.splice(sel.i + 1, 0, { ...d.overlays[sel.i], id: newId(), start: snapToFrame(d.overlays[sel.i].start + d.overlays[sel.i].d) }))} disabled={tl.overlays.length >= MAX_OVERLAYS} />
                <IconButton size="sm" icon="trash" label="Remove" variant="danger" onClick={() => removeOverlay(sel.i)} />
              </div>
            </div>
          ) : tr && sel ? (
            <div role="group" aria-label="Transition settings" className={FOOTER_LINE}>
              <div className="shrink-0 text-micro leading-tight whitespace-nowrap">
                <p className="font-medium text-ink">Transition</p>
                <p className="text-ink-faint">
                  Scene {sel.i + 1} → {sel.i + 2}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <TransitionIcon name={tr.name} width={28} />
                <select
                  value={tr.name}
                  onChange={(e) => {
                    const name = TRANSITIONS.find((x) => x.name === e.target.value)?.name;
                    if (!name) return;
                    apply((d) => void (d.transitions[sel.i] = { name, d: name === "Cut" ? 0 : d.transitions[sel.i].d || 0.8 }));
                  }}
                  aria-label="Transition"
                  title="Transition"
                  className={MINI_FIELD}
                >
                  {TRANSITIONS.map((x) => (
                    <option key={x.name} value={x.name}>
                      {x.name}
                    </option>
                  ))}
                </select>
              </div>
              {tr.name !== "Cut" && (
                <div className="flex shrink-0 items-center gap-1.5" title="How long the transition lasts">
                  <span className="flex w-16">
                    <Slider min={0.2} max={2} step={0.1} value={tr.d} onChange={(e) => apply((d) => void (d.transitions[sel.i].d = Number(e.target.value)))} aria-label="Transition length" />
                  </span>
                  <span className="font-mono text-micro tabular-nums">
                    {tr.d.toFixed(1)} s{overlap(tl, sel.i) < tr.d && ` (${overlap(tl, sel.i).toFixed(1)} s fits)`}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <p className="px-0.5 text-ink-faint">Select a scene, transition, sound or overlay to edit it.</p>
          )}
          {s && sel && (
            <div role="group" aria-label={`Sound in scene ${sel.i + 1}`} className={FOOTER_LINE}>
              {s.type === "video" && <Level icon="video" label="This clip's own sound" value={s.volume ?? 1} onChange={(volume) => update(sel.i, { volume })} />}
              <Level icon="mic" label="Voice-over during this scene" value={s.levels?.voice ?? 1} onChange={(voice) => update(sel.i, { levels: { ...s.levels, voice } })} />
              <Level icon="music" label="Music during this scene" value={s.levels?.music ?? 1} onChange={(music) => update(sel.i, { levels: { ...s.levels, music } })} />
            </div>
          )}
          {ov && sel && <OverlayChange key={ov.id} prompt={ov.prompt} onChange={(change) => overlayRequest("PATCH", { index: sel.i, change })} />}
          {tr && sel && (
            <BridgeForm
              key={sel.i}
              compact
              models={bridgeModels}
              resolution={tl.resolution}
              blocked={tl.scenes[sel.i]?.type === "gen" || tl.scenes[sel.i + 1]?.type === "gen" ? "Wait for the generated scene next to it to finish first." : null}
              placeholder="A scene in between: what happens…"
              onSubmit={async (body) => {
                if (!(await saveNow())) return "Save failed, so nothing was generated. Try again.";
                const res = await fetch(`/api/studio/${project.id}/bridge`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ after: sel.i, ...body }) }).catch(() => null);
                const data = (await res?.json().catch(() => ({}))) as { project?: StudioProject; generation?: GenerationView; error?: string } | undefined;
                if (!res?.ok || !data?.project || !data.generation) return data?.error ?? "Couldn't start the scene. Check your connection.";
                addGen(data.generation);
                setTl(data.project.timeline);
                setSel({ k: "s", i: sel.i + 1 });
                return null;
              }}
            />
          )}
        </div>
      </footer>
      )}

      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-canvas/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Add a screen" onPointerDown={(e) => e.target === e.currentTarget && setModal(null)}>
          {modal.step === "menu" ? (
            <div className="glass-3 space-y-3 rounded-panel p-5">
              <div className="flex items-center justify-between gap-6">
                <p className="text-lead font-medium text-ink">Add a screen</p>
                <IconButton icon="x" label="Close (Esc)" tip="bottom" variant="ghost" onClick={() => setModal(null)} />
              </div>
              <div className="flex gap-2">
                <MenuTile icon="video" label="Video from your library" onClick={() => setModal({ step: "pick", type: "video" })} />
                <MenuTile icon="image" label="Image from your library" onClick={() => setModal({ step: "pick", type: "image" })} />
                <MenuTile icon="color" label="Color screen" onClick={() => addScene({ id: newId(), type: "color", name: "Color", color: "#111111", d: 1 })} />
                <MenuTile icon="text" label="Title card" onClick={() => addScene({ id: newId(), type: "text", name: "Title", color: "#1b1740", textColor: "#ffffff", text: "Your title", d: 2 })} />
                <a
                  href="/video"
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Generate a clip (opens Video)"
                  data-tip="Generate a clip (opens Video)"
                  className={`${tipAt("end")} ${TILE} text-accent-strong`}
                >
                  <Icon name="sparkles" className="size-6" />
                </a>
              </div>
              <p className="text-caption text-ink-faint">Added at the end. Generated clips show up under Video once they finish.</p>
            </div>
          ) : modal.step === "overlay" ? (
            <OverlayForm at={snapToFrame(shownT >= total - 1 / FPS ? 0 : shownT)} onClose={() => setModal(null)} onSubmit={(body) => overlayRequest("POST", body)} />
          ) : modal.step === "tracks" ? (
            <TracksForm
              tracks={tl.tracks}
              onAdd={(track) => setTl((prev) => (prev.tracks.length >= MAX_TRACKS ? prev : { ...prev, tracks: [...prev.tracks, { ...track, id: newId() }] }))}
              onRename={(id, name) => setTl((prev) => ({ ...prev, tracks: prev.tracks.map((x) => (x.id === id ? { ...x, name } : x)) }))}
              onRemove={(id) => setTl((prev) => withoutTrack(prev, id))}
              onClose={() => setModal(null)}
            />
          ) : modal.step === "sound" ? (
            <SoundPicker items={allAudio} voiceModels={voiceModels} musicEngines={musicEngines} videoS={total} at={snapToFrame(shownT >= total - 1 / FPS ? 0 : shownT)} onPick={addSound} onEffect={(item) => {
              // Now in the library: keep it so it plays, then add it like any library sound.
              setUploadedAudio((u) => [item, ...u.filter((x) => x.id !== item.id)]);
              addSound(item, "effect");
            }} onUpload={uploadAudio} onVoice={makeVoice} onMusic={makeMusic} onClose={() => setModal(null)} onRefresh={() => router.refresh()} />
          ) : (
            <MediaPicker
              type={modal.type}
              items={allMedia.filter((m) => m.type === modal.type)}
              replacing={modal.replace != null}
              onPick={pick}
              onBack={() => setModal(modal.replace != null ? null : { step: "menu" })}
              onRefresh={() => router.refresh()}
              onUpload={upload}
              orientation={tl.ratio === "9:16" ? "portrait" : tl.ratio === "1:1" ? "square" : "landscape"}
              onStock={(m) => {
                // Now in the library: keep it so its thumbnail shows, then add it like any library item.
                setUploaded((u) => [m, ...u.filter((x) => x.id !== m.id)]);
                pick(m);
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

const TILE = "flex size-16 items-center justify-center rounded-card border border-line bg-surface-2 text-ink-soft transition-colors hover:border-accent/50 hover:bg-surface-3 hover:text-ink";

function MenuTile({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} data-tip={label} onClick={onClick} className={`${tipAt("top")} ${TILE}`}>
      <Icon name={icon} className="size-6" />
    </button>
  );
}

function MediaPicker({
  type,
  items,
  replacing,
  onPick,
  onBack,
  onRefresh,
  onUpload,
  orientation,
  onStock,
}: {
  type: "video" | "image";
  items: MediaItem[];
  replacing: boolean;
  onPick: (m: MediaItem, part?: AnimationScene) => void;
  onBack: () => void;
  onRefresh: () => void;
  onUpload: (f: File) => void;
  orientation: "landscape" | "portrait" | "square";
  onStock: (m: MediaItem) => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  // Library: your own media. Stock: Pexels, copied into the library when picked.
  const [source, setSource] = useState<"library" | "stock">("library");
  // An animation opens its scenes: add the whole video or one scene of it.
  const [anim, setAnim] = useState<MediaItem | null>(null);
  if (anim?.scenes)
    return (
      <div className="glass-3 flex max-h-[85vh] w-full max-w-xl flex-col gap-3 rounded-panel p-5">
        <div className="flex items-center gap-2">
          <IconButton icon="back" label="Back to the videos" tip="bottom" variant="ghost" onClick={() => setAnim(null)} />
          <p className="line-clamp-1 flex-1 text-lead font-medium text-ink">{anim.label}</p>
        </div>
        <ul className="space-y-1 overflow-y-auto">
          <li>
            <button type="button" onClick={() => onPick(anim)} className="flex w-full items-center justify-between gap-3 rounded-control border border-line bg-surface-2 px-3 py-2 text-left text-body text-ink transition-colors hover:border-accent/50 hover:bg-surface-3">
              <span>Whole video</span>
              <span className="font-mono text-caption text-ink-faint">{anim.durationS != null ? `${anim.durationS}s` : ""}</span>
            </button>
          </li>
          {anim.scenes.map((sc, k) => (
            <li key={k}>
              <button type="button" onClick={() => onPick(anim, sc)} className="flex w-full items-center justify-between gap-3 rounded-control border border-line bg-surface-2 px-3 py-2 text-left text-body text-ink transition-colors hover:border-accent/50 hover:bg-surface-3">
                <span className="line-clamp-1">
                  {k + 1}. {sc.title || "Scene"}
                </span>
                <span className="shrink-0 font-mono text-caption text-ink-faint">
                  {sc.start.toFixed(1)}–{sc.end.toFixed(1)}s
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  return (
    <div className="glass-3 flex max-h-[85vh] w-full max-w-3xl flex-col gap-3 rounded-panel p-5">
      <div className="flex items-center gap-2">
        <IconButton icon="back" label={replacing ? "Close" : "Back"} tip="bottom" variant="ghost" onClick={onBack} />
        <p className="flex-1 text-lead font-medium text-ink">{replacing ? `Replace with ${type === "image" ? "an image" : "a video"}` : `Add ${type === "image" ? "an image" : "a video"}`}</p>
        {type === "image" && (
          <>
            <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => e.target.files?.[0] && onUpload(e.target.files[0])} />
            <IconButton icon="upload" label="Upload an image" tip="bottom" onClick={() => file.current?.click()} />
          </>
        )}
        <IconButton icon="refresh" label="Refresh the library" tip="bottom" onClick={onRefresh} />
      </div>
      <div role="tablist" className="flex gap-1 text-body">
        {(["library", "stock"] as const).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={source === k}
            onClick={() => setSource(k)}
            className={`h-8 rounded-full px-3.5 text-caption font-medium transition-colors ${source === k ? "bg-ink text-canvas" : "glass-1 text-ink-soft hover:text-ink"}`}
          >
            {k === "library" ? "Your library" : `Stock ${type === "image" ? "photos" : "videos"}`}
          </button>
        ))}
      </div>
      {source === "stock" ? (
        <StockSearch kind={type === "image" ? "photo" : "video"} orientation={orientation} onPicked={onStock} />
      ) : items.length === 0 ? (
        <p className="text-body text-ink-muted">No {type}s in the library yet.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-4">
          {items.map((m) => (
            <li key={m.id}>
              <button type="button" onClick={() => (m.scenes?.length ? setAnim(m) : onPick(m))} className="w-full space-y-1 rounded-control border border-line bg-surface-2 p-1.5 text-left transition-colors hover:border-accent/50">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={thumb(m) ?? m.url} alt="" loading="lazy" className="aspect-video w-full rounded-chip bg-canvas object-cover" />
                <span className="line-clamp-1 text-caption text-ink-soft">{m.label}</span>
                <span className="flex gap-2 text-micro text-ink-faint">
                  {m.durationS != null && <span>{m.durationS}s</span>}
                  {m.scenes?.length ? <span className="text-accent-strong">{m.scenes.length} scenes ›</span> : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One scene in the preview at `local` seconds into it; videos follow the playhead. */
function SceneLayer({ scene, gen, item, local, playing, volume }: { scene: Scene; gen: GenerationView | null | undefined; item: MediaItem | undefined; local: number; playing: boolean; volume: number }) {
  const video = useRef<HTMLVideoElement>(null);
  const inS = scene.type === "video" ? scene.inS : 0;
  // The browser plays at most full volume; the render goes up to 200%.
  useEffect(() => {
    if (video.current) setLoudness(video.current, volume);
  }, [volume, item?.url]);
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const want = inS + Math.max(0, local);
    if (playing) {
      if (v.paused) void v.play().catch(() => {});
      if (Math.abs(v.currentTime - want) > 0.25) v.currentTime = want;
    } else {
      if (!v.paused) v.pause();
      if (Math.abs(v.currentTime - want) > 0.01) v.currentTime = want;
    }
  }, [inS, local, playing]);
  if (scene.type === "gen")
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-body text-ink-soft" style={{ background: STRIPES }}>
        <Icon name="sparkles" className="size-6" />
        {genLabel(gen, Boolean(scene.startAssetId))}
      </div>
    );
  if (scene.type === "color") return <div className="absolute inset-0" style={{ background: scene.color }} />;
  if (scene.type === "text")
    return (
      <div className="absolute inset-0 flex items-center justify-center overflow-hidden" style={{ background: scene.color }}>
        <div className="px-[8%] text-center break-words whitespace-pre-wrap" style={{ color: scene.textColor, font: TITLE_FONT.replace("{size}", `${TITLE_SIZE * 100}cqh`), lineHeight: 1.15 }}>
          {scene.text}
        </div>
      </div>
    );
  if (!item) return <div className="absolute inset-0 flex items-center justify-center text-body text-ink-muted">This {scene.type} is no longer in the library</div>;
  if (scene.type === "image") {
    // The same view the render shows at this moment: a zoom from the view's top-left corner.
    const v = scene.effect ? effectView(scene.effect, Math.max(0, local) / scene.d) : null;
    const move = v ? { transformOrigin: "0 0", transform: `scale(${v.zoom}) translate(${-v.left * 100}%, ${-v.top * 100}%)` } : undefined;
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={item.url} alt="" className="absolute inset-0 h-full w-full object-contain" style={move} />;
  }
  return <video ref={video} src={item.url} playsInline preload="auto" className="absolute inset-0 h-full w-full object-contain" />;
}

/** `fromImage`: animated from a storyboard image, so there are no frames to wait for. */
function genLabel(g: GenerationView | null | undefined, fromImage = false): string {
  if (!g) return "Generating…";
  if (g.status === "failed") return "Couldn't be generated";
  if (g.status === "succeeded") return "Ready";
  return g.status === "running" ? "Generating…" : fromImage ? "Queued…" : "Waiting for the frames…";
}

function durationOptions(m: ModelOption): number[] {
  const c = m.capabilities;
  if (c.durations) return c.durations;
  const min = c.minDuration ?? 1;
  const max = Math.min(c.maxDuration ?? 10, MAX_SCENE_S);
  return Array.from({ length: max - min + 1 }, (_, i) => min + i);
}

/** Generate a scene for this join: it starts on the last frame before and ends on the first frame after. */
function BridgeForm({
  models,
  resolution,
  blocked,
  onSubmit,
  title = "Generate a scene in between",
  blurb = "Starts on the last frame before this join and ends on the first frame after it.",
  empty = "No video model that can end on a given frame is set up, so scenes can't be generated in between.",
  action = "Generate scene",
  placeholder = "What happens in between…",
  promptValue,
  onPromptChange,
  compact = false,
}: {
  models: ModelOption[];
  resolution: string;
  blocked: string | null;
  onSubmit: (body: { modelId: string; prompt: string; duration: number; resolution: string | null; generateAudio: boolean }) => Promise<string | null>;
  title?: string;
  blurb?: string;
  empty?: string;
  action?: string;
  placeholder?: string;
  /** Controlled prompt (the storyboard keeps it on the scene); otherwise the form keeps its own. */
  promptValue?: string;
  onPromptChange?: (v: string) => void;
  /** One line, for the footer. */
  compact?: boolean;
}) {
  const [modelId, setModelId] = useState(models[0]?.id ?? "");
  const model = models.find((m) => m.id === modelId) ?? models[0];
  const [duration, setDuration] = useState(5);
  const [ownPrompt, setOwnPrompt] = useState("");
  const prompt = promptValue ?? ownPrompt;
  const setPrompt = onPromptChange ?? setOwnPrompt;
  const [audio, setAudio] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!model) return <p className={compact ? "min-w-0 flex-1 text-ink-faint" : "border-t border-line pt-3 text-caption text-ink-faint"}>{empty}</p>;
  const caps = model.capabilities;
  const options = durationOptions(model);
  const d = options.includes(duration) ? duration : (options.find((x) => x >= duration) ?? options[options.length - 1]);
  const res = caps.resolutions ? (caps.resolutions.includes(resolution) ? resolution : caps.resolutions[0]) : null;
  const withAudio = Boolean(caps.supportsAudio && audio);
  let estimate = 0;
  try {
    estimate = estimateVideoMicros(model.pricing, caps, { resolution: res, ratio: null, duration: d, audio: withAudio });
  } catch {
    estimate = 0;
  }
  async function go() {
    if (model.tier === "premium" && !window.confirm(`${model.name} is a premium model. This scene will cost about ${formatUsd(estimate)}. Continue?`)) return;
    setBusy(true);
    setError(null);
    const err = await onSubmit({ modelId: model.id, prompt, duration: d, resolution: res, generateAudio: withAudio });
    setBusy(false);
    if (err) setError(err);
    else if (!onPromptChange) setOwnPrompt("");
  }
  const field = FIELD;
  if (compact)
    return (
      <div role="group" aria-label={title} title={blurb} className="flex min-w-72 flex-1 flex-col">
        {blocked ? (
          <p className="text-warning">{blocked}</p>
        ) : (
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <input value={prompt} onChange={(e) => setPrompt(e.target.value)} maxLength={2000} placeholder={placeholder} aria-label="What happens in the new scene" className={`min-w-28 flex-1 ${MINI_FIELD}`} />
            <select value={model.id} onChange={(e) => setModelId(e.target.value)} aria-label="Video model" title={caps.startImageNote ?? "Video model"} className={`max-w-32 ${MINI_FIELD}`}>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {m.tier === "premium" ? " · premium" : ""}
                </option>
              ))}
            </select>
            <select value={d} onChange={(e) => setDuration(Number(e.target.value))} aria-label="Length" title="Length" className={MINI_FIELD}>
              {options.map((x) => (
                <option key={x} value={x}>
                  {x} s
                </option>
              ))}
            </select>
            {caps.supportsAudio && (
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={audio} onChange={(e) => setAudio(e.target.checked)} className="accent-(--color-accent)" /> Sound
              </label>
            )}
            <span className="font-mono tabular-nums">≈ {formatUsd(estimate)}</span>
            <IconButton size="sm" icon="sparkles" label={busy ? "Starting…" : prompt.trim() ? `${action} (≈ ${formatUsd(estimate)})` : "Describe the scene first"} tip="end" variant="primary" onClick={go} disabled={busy || !prompt.trim()} />
          </div>
        )}
        {error && (
          <p role="alert" className="pt-1 text-danger">
            {error}
          </p>
        )}
      </div>
    );
  return (
    <div className="space-y-2 border-t border-line pt-3 text-caption text-ink-muted">
      <p className="text-body font-medium text-ink">{title}</p>
      {blurb && <p>{blurb}</p>}
      {blocked ? (
        <p className="text-warning">{blocked}</p>
      ) : (
        <>
          <select value={model.id} onChange={(e) => setModelId(e.target.value)} aria-label="Video model" className={`${field} w-full`}>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {m.tier === "premium" ? " · premium" : ""}
              </option>
            ))}
          </select>
          <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={3} maxLength={2000} placeholder={placeholder} aria-label="What happens in the new scene" className={`${field} w-full resize-y`} />
          <div className="flex items-center gap-2">
            <select value={d} onChange={(e) => setDuration(Number(e.target.value))} aria-label="Length" className={field}>
              {options.map((x) => (
                <option key={x} value={x}>
                  {x} s
                </option>
              ))}
            </select>
            {caps.supportsAudio && (
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={audio} onChange={(e) => setAudio(e.target.checked)} className="accent-(--color-accent)" /> Sound
              </label>
            )}
            <span className="ml-auto font-mono tabular-nums">≈ {formatUsd(estimate)}</span>
            <IconButton
              icon="sparkles"
              label={busy ? "Starting…" : prompt.trim() ? `${action} (≈ ${formatUsd(estimate)})` : "Describe the scene first"}
              tip="end"
              variant="primary"
              onClick={go}
              disabled={busy || !prompt.trim()}
            />
          </div>
          {caps.startImageNote && <p className="text-ink-faint">{caps.startImageNote}</p>}
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** Searches Pexels; picking one copies it into the library (once) and adds it. */
function StockSearch({ kind, orientation, onPicked }: { kind: "photo" | "video"; orientation: "landscape" | "portrait" | "square"; onPicked: (m: MediaItem) => void }) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<StockItem[]>([]);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);

  async function search(next: number) {
    if (!q.trim()) return;
    setBusy(true);
    setError(null);
    const qs = new URLSearchParams({ kind, q: q.trim(), page: String(next), orientation });
    const res = await fetch(`/api/stock?${qs}`).catch(() => null);
    const data = (await res?.json().catch(() => null)) as { items?: StockItem[]; more?: boolean; error?: string } | null;
    setBusy(false);
    setSearched(true);
    if (!res?.ok || !data?.items) return setError(data?.error ?? "The search failed. Try again.");
    setItems((prev) => (next === 1 ? data.items! : [...prev, ...data.items!]));
    setMore(Boolean(data.more));
    setPage(next);
  }

  async function take(it: StockItem) {
    setImporting(it.id);
    setError(null);
    const res = await fetch("/api/stock", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, id: it.id }) }).catch(() => null);
    const data = (await res?.json().catch(() => null)) as { item?: MediaItem; error?: string } | null;
    setImporting(null);
    if (!res?.ok || !data?.item) return setError(data?.error ?? "Couldn't add it. Try again.");
    onPicked(data.item);
  }

  return (
    <div className="flex min-h-0 flex-col gap-3">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void search(1);
        }}
      >
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={kind === "photo" ? "Search stock photos, or paste a Pexels link" : "Search stock videos, or paste a Pexels link"}
          aria-label="Search stock"
          className={`min-w-0 flex-1 ${FIELD}`}
        />
        <UiButton type="submit" icon="search" label={busy && page === 1 ? "Searching…" : "Search"} tip="end" variant="primary" busy={busy && page === 1} disabled={busy || !q.trim()} />
      </form>
      {error && (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      )}
      {searched && !error && items.length === 0 && <p className="text-body text-ink-muted">Nothing found. Try other words.</p>}
      {items.length > 0 && (
        <div className="min-h-0 space-y-2 overflow-y-auto">
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {items.map((it) => (
              <li key={it.id}>
                <button
                  type="button"
                  disabled={importing !== null}
                  onClick={() => take(it)}
                  title={it.alt}
                  className="relative w-full space-y-1 rounded-control border border-line bg-surface-2 p-1.5 text-left transition-colors hover:border-accent/50 disabled:opacity-60"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={it.thumb} alt="" loading="lazy" className="aspect-video w-full rounded-chip bg-canvas object-cover" />
                  <span className="line-clamp-1 text-caption text-ink-soft">{it.alt}</span>
                  <span className="flex justify-between gap-2 text-micro text-ink-faint">
                    <span className="truncate">by {it.author}</span>
                    {it.durationS != null && <span>{it.durationS}s</span>}
                  </span>
                  {importing === it.id && <span className="absolute inset-1 flex items-center justify-center rounded-chip bg-canvas/70 text-caption text-ink backdrop-blur-sm">Adding…</span>}
                </button>
              </li>
            ))}
          </ul>
          {more && (
            <div className="flex justify-center">
              <UiButton icon="chevronDown" label={busy ? "Loading…" : "More"} busy={busy} disabled={busy} onClick={() => search(page + 1)} />
            </div>
          )}
        </div>
      )}
      <p className="text-micro text-ink-faint">
        From{" "}
        <a href="https://www.pexels.com" target="_blank" rel="noreferrer" className="underline hover:text-ink">
          Pexels
        </a>
        , free to use. Picking one saves a copy to your library.
      </p>
    </div>
  );
}

/**
 * Storyboard: one panel per shot. An image is a shot's first frame: describe what happens and
 * Animate makes a clip that starts on it (it takes the image's place in the timeline).
 */
function Storyboard({
  tl,
  itemOf,
  genById,
  sel,
  models,
  onSelect,
  onPrompt,
  onAnimate,
  onBackToImage,
  onAdd,
}: {
  tl: Timeline;
  itemOf: (s: Scene) => MediaItem | undefined;
  genById: Map<string, GenerationView>;
  sel: number | null;
  models: ModelOption[];
  onSelect: (i: number) => void;
  onPrompt: (i: number, text: string) => void;
  onAnimate: (i: number, body: { modelId: string; prompt: string; duration: number; resolution: string | null; generateAudio: boolean }) => Promise<string | null>;
  onBackToImage: (i: number) => void;
  onAdd: () => void;
}) {
  const aspect = tl.ratio === "9:16" ? "9 / 16" : tl.ratio === "1:1" ? "1 / 1" : "16 / 9";
  return (
    <ul className="grid shrink-0 gap-3 sm:grid-cols-2 lg:max-h-[42vh] lg:overflow-y-auto xl:grid-cols-3">
      {tl.scenes.map((sc, i) => {
        const img = thumb(itemOf(sc));
        const g = sc.type === "gen" ? genById.get(sc.generationId) : undefined;
        const on = sel === i;
        return (
          <li key={sc.id} className={`space-y-2 rounded-card border bg-surface-2 p-2.5 shadow-card transition-colors ${on ? "border-accent shadow-glow" : "border-line"}`}>
            <button type="button" onClick={() => onSelect(i)} className="block w-full text-left">
              <span
                className="flex w-full items-center justify-center overflow-hidden rounded-control bg-cover bg-center text-ink-soft"
                style={{
                  aspectRatio: aspect,
                  ...(sc.type === "gen" ? { background: STRIPES } : sc.type === "color" || sc.type === "text" ? { background: sc.color } : img ? { backgroundImage: `url("${img}")` } : { background: VIDEO_COLOR }),
                }}
              >
                {sc.type === "text" ? (
                  <span className="truncate px-2 text-body" style={{ color: sc.textColor }}>
                    {sc.text}
                  </span>
                ) : sc.type === "gen" ? (
                  <span className="px-2 text-center text-caption">{genLabel(g, Boolean(sc.startAssetId))}</span>
                ) : (
                  !img && <Icon name={TYPE_ICON[sc.type]} className="size-6" />
                )}
              </span>
              <span className="mt-1.5 flex justify-between gap-2 text-caption">
                <span className="truncate text-ink">
                  {i + 1}. {sc.name}
                </span>
                <span className="shrink-0 text-ink-faint tabular-nums">
                  {TYPE_LABEL[sc.type]} · {sc.d.toFixed(1)}s
                </span>
              </span>
            </button>
            {sc.type === "image" ? (
              <BridgeForm
                models={models}
                resolution={tl.resolution}
                blocked={null}
                title="Animate this shot"
                blurb="The clip starts on this image and takes its place."
                empty="No video model that starts on an image is set up."
                action="Animate"
                placeholder="What happens in this shot…"
                promptValue={sc.prompt ?? ""}
                onPromptChange={(v) => onPrompt(i, v)}
                onSubmit={(body) => onAnimate(i, body)}
              />
            ) : sc.type === "gen" ? (
              <div className="space-y-1 text-caption text-ink-muted">
                {sc.prompt && <p className="line-clamp-3">{sc.prompt}</p>}
                {g?.status === "failed" && (
                  <>
                    <p className="text-danger">{g.error ?? "It failed."}</p>
                    {sc.startAssetId && (
                      <IconButton icon="back" label="Back to the image" onClick={() => onBackToImage(i)} />
                    )}
                  </>
                )}
              </div>
            ) : (
              sc.prompt && <p className="line-clamp-3 text-caption text-ink-muted">{sc.prompt}</p>
            )}
          </li>
        );
      })}
      <li>
        <button
          type="button"
          onClick={onAdd}
          className="flex w-full flex-col items-center justify-center gap-2 rounded-card border border-dashed border-line-strong text-body text-ink-muted transition-colors hover:border-accent/50 hover:bg-surface-2 hover:text-ink"
          style={{ aspectRatio: aspect }}
        >
          <Icon name="plus" className="size-6" />
          Add a frame
          <span className="text-caption text-ink-faint">an image from your library, stock or an upload</span>
        </button>
      </li>
    </ul>
  );
}

/** Plays one sound in the preview while the playhead is over it, at its volume and fades. */
function SoundPlayer({ sound, url, t, playing, end, lane }: { sound: Sound; url: string; t: number; playing: boolean; end: number; lane: number }) {
  const el = useRef<HTMLAudioElement>(null);
  const local = t - sound.start;
  const on = local >= 0 && local < sound.d && t < end;
  useEffect(() => {
    const a = el.current;
    if (!a) return;
    if (!on || !playing) {
      if (!a.paused) a.pause();
      return;
    }
    const fade = Math.min(sound.fadeIn > 0 ? local / sound.fadeIn : 1, sound.fadeOut > 0 ? (sound.d - local) / sound.fadeOut : 1, 1);
    setLoudness(a, sound.volume * lane * fade);
    const want = sound.inS + local;
    if (Math.abs(a.currentTime - want) > 0.3) a.currentTime = want;
    if (a.paused) void a.play().catch(() => {});
  }, [on, playing, local, sound.inS, sound.volume, sound.fadeIn, sound.fadeOut, sound.d, lane]);
  return <audio ref={el} src={url} preload="auto" className="hidden" />;
}

/** Add a sound: speak a script with a voice, or pick (or upload) audio from the library. */
type MusicEngines = { elevenlabs: boolean; suno: boolean };
type MusicBody = { engine: "elevenlabs" | "suno"; brief: string; lengthS: number; vocals: boolean; lyrics?: string; title?: string };
// Suno's V6 length limits and the estimate per request (two takes); ElevenLabs Music is up to 300 s at $0.60 a started minute.
const SUNO_S = { min: 10, max: 360, usd: 0.06 };
const ELEVEN_MUSIC = { min: 3, max: 300, usdPerMinute: 0.6 };

function SoundPicker({
  items,
  voiceModels,
  musicEngines,
  videoS,
  at,
  onPick,
  onEffect,
  onUpload,
  onVoice,
  onMusic,
  onClose,
  onRefresh,
}: {
  items: SoundItem[];
  voiceModels: ModelOption[];
  musicEngines: MusicEngines;
  videoS: number;
  at: number;
  onPick: (item: SoundItem, kind: Sound["kind"]) => void;
  onEffect: (item: SoundItem) => void;
  onUpload: (f: File) => Promise<string | null>;
  onVoice: (body: { text: string; voiceModelId: string; voice: string }) => Promise<string | null>;
  onMusic: (body: MusicBody) => Promise<string | null>;
  onClose: () => void;
  onRefresh: () => void;
}) {
  const [tab, setTab] = useState<"voice" | "music" | "effect" | "library">(voiceModels.length ? "voice" : "library");
  const [text, setText] = useState("");
  const [voiceModelId, setVoiceModelId] = useState(voiceModels[0]?.id ?? "");
  const model = voiceModels.find((m) => m.id === voiceModelId);
  const [voice, setVoice] = useState(voiceModels[0]?.capabilities.voices?.[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const maxChars = model?.capabilities.maxChars ?? 3000;
  const micros = model ? Math.round((text.trim().length / 1000) * model.pricing.usd * MICROS) : 0;

  async function make() {
    setBusy(true);
    setError(null);
    setError(await onVoice({ text: text.trim(), voiceModelId, voice }));
    setBusy(false);
  }

  async function upload(f: File) {
    setBusy(true);
    setError(null);
    const err = await onUpload(f);
    setBusy(false);
    if (err) setError(err);
    else setTab("library");
  }

  return (
    <div className="glass-3 flex max-h-[85vh] w-full max-w-2xl flex-col gap-3 rounded-panel p-5">
      <div className="flex items-center gap-2">
        <p className="flex-1 text-lead font-medium text-ink">Add a sound at {timecode(at)}</p>
        <input ref={file} type="file" accept="audio/mpeg,audio/mp3,audio/wav,audio/x-wav,.mp3,.wav" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
        <IconButton icon="upload" label={busy ? "Uploading…" : "Upload audio (MP3 or WAV)"} tip="bottom" onClick={() => file.current?.click()} disabled={busy} />
        <IconButton icon="refresh" label="Refresh the library" tip="bottom" onClick={onRefresh} />
        <IconButton icon="x" label="Close (Esc)" tip="bottom" variant="ghost" onClick={onClose} />
      </div>
      <div role="tablist" className="flex gap-1 text-body">
        {(["voice", "music", "effect", "library"] as const).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`h-8 rounded-full px-3.5 text-caption font-medium transition-colors ${tab === k ? "bg-ink text-canvas" : "glass-1 text-ink-soft hover:text-ink"}`}>
            {k === "voice" ? "Voice from a script" : k === "music" ? "Music to a brief" : k === "effect" ? "Sound effects" : "Your library"}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-body text-danger">
          {error}
        </p>
      )}
      {tab === "music" ? (
        <MusicForm engines={musicEngines} videoS={Math.max(1, Math.round(videoS - at))} onMusic={onMusic} />
      ) : tab === "effect" ? (
        <EffectSearch onPicked={onEffect} />
      ) : tab === "voice" ? (
        voiceModels.length === 0 ? (
          <p className="text-body text-ink-muted">No voice models are switched on. Add an ElevenLabs or fal key in Settings.</p>
        ) : (
          <div className="space-y-3">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, maxChars))}
              rows={5}
              placeholder="What the voice says…"
              aria-label="Voice-over script"
              className={`w-full resize-y ${FIELD}`}
            />
            <div className="flex flex-wrap items-center gap-2 text-body">
              {voiceModels.length > 1 && (
                <select
                  value={voiceModelId}
                  onChange={(e) => {
                    setVoiceModelId(e.target.value);
                    setVoice(voiceModels.find((m) => m.id === e.target.value)?.capabilities.voices?.[0]?.id ?? "");
                  }}
                  aria-label="Voice model"
                  className={FIELD}
                >
                  {voiceModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              )}
              <select value={voice} onChange={(e) => setVoice(e.target.value)} aria-label="Voice" className={FIELD}>
                {(model?.capabilities.voices ?? []).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
              <VoicePreview voiceModelId={voiceModelId} voice={voice} />
              <span className="ml-auto text-caption text-ink-faint">
                {text.length}/{maxChars}
              </span>
            </div>
            <div className="flex justify-end">
              <UiButton icon="mic" label={busy ? "Starting…" : `Make the voice-over (≈ ${formatUsd(micros)})`} tip="end" variant="primary" busy={busy} onClick={make} disabled={busy || !text.trim() || !voice} />
            </div>
            <p className="text-caption text-ink-faint">It goes on the voice-over lane at the playhead, and into the library.</p>
          </div>
        )
      ) : items.length === 0 ? (
        <p className="text-body text-ink-muted">No audio in the library yet. Upload an MP3 or WAV, or make a voice from a script.</p>
      ) : (
        <ul className="space-y-1 overflow-y-auto">
          {items.map((m) => (
            <li key={m.id} className="flex items-center gap-2 rounded-control border border-line bg-surface-2 px-2.5 py-1.5">
              <span className="min-w-0 flex-1">
                <span className="line-clamp-1 text-body text-ink">{m.label}</span>
                <span className="font-mono text-micro text-ink-faint tabular-nums">{m.durationS != null ? `${m.durationS}s` : ""}</span>
              </span>
              <audio src={m.url} controls preload="none" className="h-8 w-48" />
              <IconButton icon="mic" label="Add as a voice-over" onClick={() => onPick(m, "voice")} />
              <IconButton icon="music" label="Add as music" onClick={() => onPick(m, "music")} />
              <IconButton icon="volume" label="Add as a sound effect" tip="end" onClick={() => onPick(m, "effect")} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Searches Freesound's sound effects through Openverse; picking one copies it into the library (once) and adds it. */
function EffectSearch({ onPicked }: { onPicked: (item: SoundItem) => void }) {
  const [q, setQ] = useState("");
  // The words the results are for: More keeps to them when the box has changed since.
  const [shown, setShown] = useState("");
  const [items, setItems] = useState<EffectItem[]>([]);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function search(words: string, next: number) {
    if (!words) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/effects?${new URLSearchParams({ q: words, page: String(next) })}`).catch(() => null);
    const data = (await res?.json().catch(() => null)) as { items?: EffectItem[]; more?: boolean; error?: string } | null;
    setBusy(false);
    if (!res?.ok || !data?.items) return setError(data?.error ?? "The search failed. Try again.");
    const found = data.items;
    setItems((prev) => (next === 1 ? found : [...prev, ...found.filter((x) => !prev.some((y) => y.id === x.id))]));
    setMore(Boolean(data.more));
    setPage(next);
    setShown(words);
  }

  async function take(it: EffectItem) {
    setAdding(it.id);
    setError(null);
    const res = await fetch("/api/effects", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: it.id }) }).catch(() => null);
    const data = (await res?.json().catch(() => null)) as { item?: SoundItem; error?: string } | null;
    setAdding(null);
    if (!res?.ok || !data?.item) return setError(data?.error ?? "Couldn't add it. Try again.");
    onPicked(data.item);
  }

  return (
    <div className="flex min-h-0 flex-col gap-3">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void search(q.trim(), 1);
        }}
      >
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} maxLength={200} placeholder="Door slam, whoosh, rain…" aria-label="Search sound effects" className={`min-w-0 flex-1 ${FIELD}`} />
        <UiButton type="submit" icon="search" label={busy ? "Searching…" : "Search"} tip="end" variant="primary" busy={busy} disabled={busy || !q.trim()} />
      </form>
      {error && (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      )}
      {shown && !busy && !error && items.length === 0 && <p className="text-body text-ink-muted">Nothing found. Try other words.</p>}
      {items.length > 0 && (
        <div className="min-h-0 space-y-2 overflow-y-auto">
          <ul className="space-y-1">
            {items.map((it) => (
              <li key={it.id} className="flex items-center gap-2 rounded-control border border-line bg-surface-2 px-2.5 py-1.5">
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-1 text-body text-ink">{it.title}</span>
                  <span className="line-clamp-1 text-micro text-ink-faint">
                    {it.durationS.toFixed(1)}s ·{" "}
                    <a href={it.pageUrl} target="_blank" rel="noreferrer" className="underline hover:text-ink">
                      {it.creator}
                    </a>{" "}
                    · {it.license}
                    {it.credit ? ", needs a credit" : ""}
                  </span>
                </span>
                <audio src={it.previewUrl} controls preload="none" className="h-8 w-48" />
                <IconButton icon="plus" label={adding === it.id ? "Adding…" : "Add at the playhead"} tip="end" onClick={() => take(it)} disabled={adding !== null} />
              </li>
            ))}
          </ul>
          {more && (
            <div className="flex justify-center">
              <UiButton icon="chevronDown" label={busy ? "Loading…" : "More"} busy={busy} disabled={busy} onClick={() => search(shown, page + 1)} />
            </div>
          )}
        </div>
      )}
      <p className="text-micro text-ink-faint">
        From{" "}
        <a href="https://freesound.org" target="_blank" rel="noreferrer" className="underline hover:text-ink">
          Freesound
        </a>
        , found through{" "}
        <a href="https://openverse.org" target="_blank" rel="noreferrer" className="underline hover:text-ink">
          Openverse
        </a>
        . Only sounds you can use commercially are shown; for a CC BY one, publish its credit with the video. Picking one saves a copy to your library.
      </p>
    </div>
  );
}

/** Adds, renames and removes the sound tracks on top of the three every video has. */
function TracksForm({ tracks, onAdd, onRename, onRemove, onClose }: { tracks: Track[]; onAdd: (track: Omit<Track, "id">) => void; onRename: (id: string, name: string) => void; onRemove: (id: string) => void; onClose: () => void }) {
  const [kind, setKind] = useState<SoundKind>("effect");
  const [name, setName] = useState("");
  const full = tracks.length >= MAX_TRACKS;
  return (
    <div className="glass-3 flex max-h-[85vh] w-full max-w-md flex-col gap-3 rounded-panel p-5">
      <div className="flex items-center gap-2">
        <p className="flex-1 text-lead font-medium text-ink">Sound tracks</p>
        <IconButton icon="x" label="Close (Esc)" tip="bottom" variant="ghost" onClick={onClose} />
      </div>
      <p className="text-caption text-ink-faint">Every video has a voice-over, a music and a sound effects track. Add more to keep overlapping sounds apart, then move a sound to one from its settings.</p>
      {tracks.length > 0 && (
        <ul className="min-h-0 space-y-1 overflow-y-auto">
          {tracks.map((x) => (
            <li key={x.id} className="flex items-center gap-2 rounded-control border border-line bg-surface-2 px-2.5 py-1.5">
              <span title={SOUND_LABEL[x.kind]}>
                <Icon name={SOUND_ICON[x.kind]} className="size-4 text-ink-faint" />
              </span>
              <input
                key={x.name}
                defaultValue={x.name}
                maxLength={40}
                aria-label="Track name"
                onBlur={(e) => {
                  const next = e.target.value.trim();
                  if (!next) e.target.value = x.name;
                  else if (next !== x.name) onRename(x.id, next);
                }}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                className={`min-w-0 flex-1 ${FIELD}`}
              />
              <IconButton icon="trash" label="Remove the track (its sounds stay)" tip="end" variant="danger" onClick={() => onRemove(x.id)} />
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim() || full) return;
          onAdd({ kind, name: name.trim() });
          setName("");
        }}
      >
        <select value={kind} onChange={(e) => setKind(e.target.value as SoundKind)} aria-label="What the track is for" className={FIELD}>
          {(Object.keys(SOUND_LABEL) as SoundKind[]).map((k) => (
            <option key={k} value={k}>
              {SOUND_LABEL[k]}
            </option>
          ))}
        </select>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Name, like Ambience" aria-label="New track's name" className={`min-w-0 flex-1 ${FIELD}`} />
        <UiButton type="submit" icon="plus" label="Add the track" tip="end" variant="primary" disabled={full || !name.trim()} />
      </form>
      {full && <p className="text-caption text-ink-faint">A video can have at most {MAX_TRACKS} added tracks.</p>}
    </div>
  );
}

/** Music made to a brief for the music lane: ElevenLabs (instrumental) or Suno (instrumental or a song). */
function MusicForm({ engines, videoS, onMusic }: { engines: MusicEngines; videoS: number; onMusic: (body: MusicBody) => Promise<string | null> }) {
  // Suno is always offered (it's what people ask for); without its key the form says where to add it.
  const [engine, setEngine] = useState<MusicBody["engine"]>("suno");
  const [brief, setBrief] = useState("");
  const [vocals, setVocals] = useState(false);
  const [lyrics, setLyrics] = useState("");
  const [title, setTitle] = useState("");
  const [lengthS, setLengthS] = useState(videoS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const suno = engine === "suno";
  const missingKey = suno ? !engines.suno : !engines.elevenlabs;
  const lim = suno ? SUNO_S : ELEVEN_MUSIC;
  const seconds = Math.min(lim.max, Math.max(lim.min, Math.round(lengthS || 0)));
  const micros = Math.round((suno ? SUNO_S.usd : Math.ceil(seconds / 60) * ELEVEN_MUSIC.usdPerMinute) * MICROS);
  const freeLength = suno && vocals && !lyrics.trim();

  async function make() {
    setBusy(true);
    setError(null);
    setError(await onMusic({ engine, brief: brief.trim(), lengthS: seconds, vocals: suno && vocals, ...(suno && vocals && lyrics.trim() ? { lyrics: lyrics.trim() } : {}), ...(suno && title.trim() ? { title: title.trim() } : {}) }));
    setBusy(false);
  }

  return (
    <div className="space-y-3">
      {error && (
        <p role="alert" className="text-body text-danger">
          {error}
        </p>
      )}
      <textarea
        value={brief}
        onChange={(e) => setBrief(e.target.value.slice(0, 500))}
        rows={3}
        placeholder="Genre, mood, instruments, tempo… e.g. warm lo-fi hip hop, soft piano, 80 bpm"
        aria-label="Music brief"
        className={`w-full resize-y ${FIELD}`}
      />
      <div className="flex flex-wrap items-center gap-2 text-body">
        <select value={engine} onChange={(e) => setEngine(e.target.value as MusicBody["engine"])} aria-label="Music engine" className={FIELD}>
          <option value="suno">Suno V6</option>
          <option value="elevenlabs">ElevenLabs Music (instrumental)</option>
        </select>
        <label className="flex items-center gap-1.5 text-ink-soft">
          Length
          <input type="number" min={lim.min} max={lim.max} value={lengthS} onChange={(e) => setLengthS(Number(e.target.value))} disabled={freeLength} aria-label="Length in seconds" className={`w-20 ${FIELD}`} />
          s
        </label>
        {suno && (
          <label className="flex items-center gap-1.5 text-ink-soft">
            <input type="checkbox" checked={vocals} onChange={(e) => setVocals(e.target.checked)} className="accent-(--color-accent)" />
            Vocals
          </label>
        )}
      </div>
      {suno && (
        <input value={title} onChange={(e) => setTitle(e.target.value.slice(0, 80))} placeholder="Title (optional)" aria-label="Song title" className={`w-full ${FIELD}`} />
      )}
      {suno && vocals && (
        <textarea
          value={lyrics}
          onChange={(e) => setLyrics(e.target.value.slice(0, 5000))}
          rows={5}
          placeholder="Lyrics (optional: leave empty and Suno writes them from the brief)"
          aria-label="Lyrics"
          className={`w-full resize-y ${FIELD}`}
        />
      )}
      {missingKey && (
        <p className="text-body text-warning">
          {suno ? "Suno needs a sunoapi.org API key." : "ElevenLabs Music needs a fal key."}{" "}
          <a href="/keys" className="underline hover:text-ink">
            Add it in Settings
          </a>
          .
        </p>
      )}
      <div className="flex justify-end">
        <UiButton icon="music" label={busy ? "Starting…" : `Make the music (≈ ${formatUsd(micros)})`} tip="end" variant="primary" busy={busy} onClick={make} disabled={busy || missingKey || brief.trim().length < 3} />
      </div>
      <p className="text-caption text-ink-faint">
        {suno
          ? `Suno makes two takes through sunoapi.org: the first goes on the music lane at the playhead, both go into the library. ${freeLength ? "With vocals and no lyrics, Suno writes the words and picks the length. " : ""}The price is an estimate; you're charged what your sunoapi.org credits actually drop.`
          : "It goes on the music lane at the playhead, and into the library."}
      </p>
    </div>
  );
}

/** An overlay page shown over the preview, kept at the playhead's moment with its own virtual clock. */
function OverlayLayer({ overlay, local, width, height }: { overlay: Overlay; local: number; width: number; height: number }) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [scale, setScale] = useState(0);
  const [loads, setLoads] = useState(0); // the page is loaded again to go back in time
  const loaded = useRef(false);
  const sent = useRef(0);
  const doc = useMemo(
    () =>
      overlayDoc(overlay.html, {
        head: `<script>${CLOCK_JS}</script>`,
        body: `<script>addEventListener("message", function (e) { if (e.data && typeof e.data.seek === "number") window.__seek(e.data.seek); }); addEventListener("load", function () { parent.postMessage({ overlayReady: true }, "*"); });</script>`,
      }),
    [overlay.html],
  );
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [width]);
  const ms = Math.max(0, local) * 1000;
  const send = useCallback((to: number) => {
    frame.current?.contentWindow?.postMessage({ seek: to }, "*");
    sent.current = to;
  }, []);
  const latestMs = useRef(ms);
  useEffect(() => {
    latestMs.current = ms;
  }, [ms]);
  // The page says when it's loaded and listening; the clock dates each animation from the first
  // moment it sees, so it's shown 0 first.
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || !(e.data as { overlayReady?: boolean })?.overlayReady) return;
      loaded.current = true;
      send(0);
      if (latestMs.current > 0) send(latestMs.current);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [send]);
  useEffect(() => {
    if (!loaded.current) return;
    if (ms < sent.current) {
      // The clock only goes forward: start the page again.
      loaded.current = false;
      sent.current = 0;
      setLoads((n) => n + 1);
    } else if (ms > sent.current) send(ms);
  }, [ms, send]);
  return (
    <div ref={box} className="pointer-events-none absolute inset-0 overflow-hidden" style={{ visibility: local < 0 ? "hidden" : "visible" }}>
      {scale > 0 && (
        <iframe
          key={loads}
          ref={frame}
          title={overlay.name}
          sandbox="allow-scripts"
          srcDoc={doc}
          className="absolute top-0 left-0 origin-top-left border-0 bg-transparent"
          style={{ width, height, transform: `scale(${scale})`, colorScheme: "normal" }}
        />
      )}
    </div>
  );
}

/** Describe an overlay; Claude writes it and it's put at the playhead. */
function OverlayForm({ at, onClose, onSubmit }: { at: number; onClose: () => void; onSubmit: (body: { prompt: string; startS: number; lengthS: number }) => Promise<string | null> }) {
  const [prompt, setPrompt] = useState("");
  const [length, setLength] = useState(4);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function go() {
    setBusy(true);
    setError(null);
    const err = await onSubmit({ prompt, startS: at, lengthS: length });
    setBusy(false);
    if (err) setError(err);
    else onClose();
  }
  return (
    <div className="glass-3 w-full max-w-md space-y-3 rounded-panel p-5">
      <div className="flex items-center justify-between">
        <p className="text-lead font-medium text-ink">Text or graphics over the video</p>
        <IconButton icon="x" label="Close" tip="end" variant="ghost" onClick={onClose} />
      </div>
      <textarea
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        rows={4}
        maxLength={2000}
        autoFocus
        placeholder="e.g. A lower third that slides in from the left: “Maria Lopez — Head of Design”, white text on a deep blue bar"
        className={`w-full ${FIELD}`}
      />
      <div className="flex items-center gap-3 text-caption text-ink-muted">
        <label className="flex items-center gap-2">
          Length (s)
          <input type="number" min={0.5} max={MAX_SCENE_S} step={0.5} value={length} onChange={(e) => setLength(Math.min(MAX_SCENE_S, Math.max(0.5, Number(e.target.value) || 4)))} className={`w-20 ${FIELD}`} />
        </label>
        <span>Starts at {timecode(at)}</span>
      </div>
      {error && <p role="alert" className="text-caption text-danger">{error}</p>}
      <div className="flex items-center justify-between gap-2">
        <p className="text-caption text-ink-faint">{busy ? "Claude is writing it. This usually takes under a minute." : "Free: written by Claude on your plan."}</p>
        <IconButton icon="sparkles" label={busy ? "Writing the overlay…" : "Write the overlay"} tip="end" variant="primary" onClick={go} disabled={busy || prompt.trim().length < 3} />
      </div>
    </div>
  );
}

/** Changing an overlay in words: Claude rewrites it. */
function OverlayChange({ prompt, onChange }: { prompt: string; onChange: (change: string) => Promise<string | null> }) {
  const [change, setChange] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function go() {
    setBusy(true);
    setError(null);
    const err = await onChange(change);
    setBusy(false);
    if (err) setError(err);
    else setChange("");
  }
  // On the footer's line, after the overlay's settings; the prompt it was made from is in the box's tooltip.
  return (
    <div className="flex min-w-56 flex-1 flex-col">
      <div className="flex items-center gap-1.5">
        <input
          value={change}
          onChange={(e) => setChange(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !busy && change.trim().length >= 3 && go()}
          maxLength={2000}
          placeholder="Change it with Claude, e.g. make the bar red"
          aria-label="Change it"
          title={`Made from: ${prompt}`}
          className={`min-w-0 flex-1 ${MINI_FIELD}`}
        />
        {busy && <Spinner className="size-3.5 shrink-0" />}
        <IconButton size="sm" icon="sparkles" label={busy ? "Claude is changing it…" : "Change with Claude"} tip="end" variant="primary" onClick={go} disabled={busy || change.trim().length < 3} />
      </div>
      {error && (
        <p role="alert" className="pt-1 text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
