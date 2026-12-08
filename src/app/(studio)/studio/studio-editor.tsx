"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { AssetView, GenerationView } from "@/lib/generations";
import { estimateVideoMicros, formatUsd, MICROS } from "@/lib/pricing";
import type { StockItem } from "@/lib/stock";
import type { AnimationScene, MediaItem, SoundItem, StudioProject } from "@/lib/studio";
import {
  FPS,
  MAX_OVERLAYS,
  MAX_SCENE_S,
  MAX_SOUNDS,
  MIN_SCENE_S,
  RATIOS,
  RESOLUTIONS,
  TITLE_FONT,
  TITLE_SIZE,
  TRANSITIONS,
  IMAGE_EFFECTS,
  effectView,
  outputSize,
  overlap,
  overlayDoc,
  sceneAt,
  sceneStarts,
  snapToFrame,
  timecode,
  totalLength,
  type ImageEffect,
  type Overlay,
  type Scene,
  type Sound,
  type Timeline,
} from "@/lib/studio-timeline";
import { CLOCK_JS } from "@/lib/animation/clock";
import type { ModelOption } from "../create-image";
import { GenerationCard } from "../generation-card";
import { postGeneration, useGenerationStreams } from "../use-generation-streams";
import { VoicePreview } from "../voice-preview";
import { useClipCache } from "./clip-cache";
import { STUDIO_CHANGED } from "./studio-events";
import { Icon, IconButton, TransitionIcon, tipAt, type IconName } from "./studio-icons";

type Sel = { k: "s" | "t" | "a" | "o"; i: number } | null;
type Modal = null | { step: "menu" } | { step: "pick"; type: "video" | "image"; replace?: number } | { step: "sound" } | { step: "overlay" };

const newId = () => crypto.randomUUID().slice(0, 13);
const clampLen = (v: number) => Math.min(MAX_SCENE_S, Math.max(MIN_SCENE_S, snapToFrame(v)));
const thumb = (m: MediaItem | undefined) => (m ? (m.url.startsWith("/media/") ? `${m.url}?w=800` : m.type === "image" ? m.url : undefined) : undefined);
const TYPE_LABEL: Record<Scene["type"], string> = { video: "Video", image: "Image", color: "Color screen", text: "Title card", gen: "Generated scene" };
const TYPE_ICON: Record<Scene["type"], IconName> = { video: "video", image: "image", color: "color", text: "text", gen: "sparkles" };
const STRIPES = "repeating-linear-gradient(135deg, #2a2550 0 8px, #3C3489 8px 16px)";
const isTyping = (el: EventTarget | null) => el instanceof HTMLElement && !!el.closest("input, textarea, select, [contenteditable=true]");
const assetOf = (s: Scene) => (s.type === "video" || s.type === "image" ? s.assetId : undefined);
const SOUND_LABEL: Record<Sound["kind"], string> = { voice: "Voice-over", music: "Music" };
const SOUND_COLOR: Record<Sound["kind"], string> = { voice: "#0f766e", music: "#a16207" };
// Where the sound lanes sit on the timeline, under the scenes.
const LANE_TOP: Record<Sound["kind"], number> = { voice: 98, music: 126 };
const OVERLAY_TOP = 154;
const OVERLAY_COLOR = "#0e7490";

/** Studio: scenes on a timeline, transitions between them, trim to the frame, render with the worker. */
export function StudioEditor({
  project,
  media,
  renders,
  bridgeModels,
  animateModels,
  audio,
  voiceModels,
  musicEngines,
  generating,
}: {
  project: StudioProject;
  media: MediaItem[];
  renders: GenerationView[];
  bridgeModels: ModelOption[];
  animateModels: ModelOption[];
  audio: SoundItem[];
  voiceModels: ModelOption[];
  musicEngines: MusicEngines;
  generating: GenerationView[];
}) {
  const router = useRouter();
  const [name, setName] = useState(project.name);
  const [tl, setTl] = useState<Timeline>(project.timeline);
  const [uploaded, setUploaded] = useState<MediaItem[]>([]);
  const [uploadedAudio, setUploadedAudio] = useState<SoundItem[]>([]);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [view, setView] = useState<"cards" | "time" | "board">("time");
  const [px, setPx] = useState(40);
  const [sel, setSel] = useState<Sel>(project.timeline.scenes.length ? { k: "s", i: 0 } : null);
  const [modal, setModal] = useState<Modal>(null);
  const [save, setSave] = useState<{ state: "saved" | "saving" | "error"; error?: string }>({ state: "saved" });
  const [note, setNote] = useState<string | null>(null);
  const [renderBusy, setRenderBusy] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const { items: renderItems, add: addRender } = useGenerationStreams(renders);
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
  const clipVolume = (sc: Scene) => (sc.type === "video" ? (sc.volume ?? 1) * tl.mix.video : 0);
  const soundEnd = useMemo(() => tl.sounds.reduce((m, so) => Math.max(m, so.start + so.d), 0), [tl.sounds]);
  const overlayEnd = useMemo(() => tl.overlays.reduce((m, o) => Math.max(m, o.start + o.d), 0), [tl.overlays]);
  const [W, H] = outputSize(tl);

  // A generated scene's clip is ready: it becomes an ordinary video scene (the server does the same on load).
  // Adjusted while rendering, once per newly finished job.
  const readyKey = [...readyClips.keys(), ...readyVoices.keys()].sort().join(",");
  const [appliedKey, setAppliedKey] = useState("");
  if (readyKey !== appliedKey) {
    setAppliedKey(readyKey);
    if (tl.scenes.some((sc) => sc.type === "gen" && readyClips.has(sc.generationId))) {
      setTl({
        ...tl,
        scenes: tl.scenes.map((sc): Scene => (sc.type === "gen" && readyClips.has(sc.generationId) ? { id: sc.id, type: "video", name: sc.name, d: sc.d, assetId: readyClips.get(sc.generationId)!.id, inS: 0, ...(sc.prompt ? { prompt: sc.prompt } : {}) } : sc)),
      });
    }
    if (tl.sounds.some((so) => !so.assetId && so.generationId && readyVoices.has(so.generationId))) {
      setTl((prev) => ({
        ...prev,
        sounds: prev.sounds.map((so): Sound => {
          const a = !so.assetId && so.generationId ? readyVoices.get(so.generationId) : undefined;
          return a ? { ...so, assetId: a.id, d: a.durationS ?? so.d } : so;
        }),
      }));
    }
  }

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
  }, [project.id, router, addGen]);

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
        // Replacing keeps the scene's place and, for whole clips and images, its length.
        d.scenes[i] = { ...next, id: old.id, d: part ? next.d : old.d } as Scene;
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

  function split() {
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

  async function render() {
    setRenderError(null);
    setRenderBusy(true);
    setPlaying(false);
    if (!(await saveNow())) {
      setRenderBusy(false);
      setRenderError("Save failed, so nothing was rendered. Try again.");
      return;
    }
    const res = await postGeneration(`/api/studio/${project.id}/render`);
    setRenderBusy(false);
    if (!res.ok) return setRenderError(res.error);
    addRender(res.generation);
  }

  async function deleteProject() {
    if (!window.confirm(`Delete “${name}”? Its renders stay in the library.`)) return;
    window.clearTimeout(timer.current);
    const res = await fetch(`/api/studio/${project.id}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) router.push("/studio");
    else setNote("Couldn't delete the project");
  }

  // ---------- Keys: Space play/pause, ←/→ a frame (Shift: 10), S split, Delete removes the scene, Esc closes the picker ----------
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keys.current = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      if (modal) {
        if (e.key === "Escape") setModal(null);
        return;
      }
      const del = (e.key === "Delete" || e.key === "Backspace") && ((sel?.k === "s" && sel.i < tl.scenes.length) || (sel?.k === "a" && sel.i < tl.sounds.length) || (sel?.k === "o" && sel.i < tl.overlays.length));
      const handled = del || e.key === " " || e.key === "ArrowRight" || e.key === "ArrowLeft" || ((e.key === "s" || e.key === "S") && !e.metaKey && !e.ctrlKey && !e.altKey);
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
      const mv = (ev: PointerEvent) => {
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
  const current = tl.scenes.length ? sceneAt(tl, shownT) : -1;
  const nextIn = current >= 0 && current + 1 < tl.scenes.length && overlap(tl, current) > 0 && shownT >= starts[current + 1] ? current + 1 : -1;
  const nextOpacity = nextIn >= 0 ? Math.min(1, (shownT - starts[nextIn]) / overlap(tl, current)) : 0;
  const s = sel?.k === "s" ? tl.scenes[sel.i] : undefined;
  const tr = sel?.k === "t" ? tl.transitions[sel.i] : undefined;
  const so = sel?.k === "a" ? tl.sounds[sel.i] : undefined;
  const ov = sel?.k === "o" ? tl.overlays[sel.i] : undefined;
  const soGen = so?.generationId && !so.assetId ? genById.get(so.generationId) : undefined;
  const sMedia = s ? itemOf(s) : undefined;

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

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/studio" aria-label="All Studio videos" data-tip="All Studio videos" className={`${tipAt("bottom")} inline-flex size-8 items-center justify-center rounded-md text-white/70 hover:bg-white/10 hover:text-white`}>
          <Icon name="back" />
        </Link>
        <input
          value={name}
          onChange={(e) => setName(e.target.value.slice(0, 80))}
          aria-label="Video name"
          className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 py-1 text-lg font-semibold outline-none hover:border-white/15 focus:border-white/30"
        />
        <span className={`text-xs ${save.state === "error" ? "text-red-400" : "text-white/40"}`} role="status">
          {save.state === "saving" ? "Saving…" : save.state === "error" ? save.error : "Saved"}
        </span>
        <select
          value={tl.ratio}
          onChange={(e) => apply((d) => void (d.ratio = e.target.value as Timeline["ratio"]))}
          aria-label="Shape"
          className="rounded-md border border-white/15 bg-black/30 px-2 py-1.5 text-sm"
        >
          {RATIOS.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
        <select
          value={tl.resolution}
          onChange={(e) => apply((d) => void (d.resolution = e.target.value as Timeline["resolution"]))}
          aria-label="Resolution"
          className="rounded-md border border-white/15 bg-black/30 px-2 py-1.5 text-sm"
        >
          {RESOLUTIONS.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
        <IconButton icon="trash" label="Delete this project" tip="bottom" variant="danger" onClick={deleteProject} />
        <IconButton icon="render" label={renderBusy ? "Starting the render…" : "Render video"} tip="bottom" variant="primary" onClick={render} disabled={renderBusy || !tl.scenes.length} />
      </div>
      {renderError && (
        <p role="alert" className="text-sm text-red-400">
          {renderError}
        </p>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="min-w-0 space-y-3">
          {/* Preview */}
          <div className="relative mx-auto overflow-hidden rounded-xl bg-black" style={{ aspectRatio: `${W} / ${H}`, width: "100%", maxWidth: `calc(52vh * ${W / H})`, containerType: "size" }}>
            {current < 0 ? (
              <button type="button" onClick={() => setModal({ step: "menu" })} className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/60 hover:text-white">
                <Icon name="plus" className="size-8" />
                <span className="text-sm">Add your first screen</span>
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
                <span className="absolute right-2 bottom-2 rounded bg-black/60 px-1.5 py-0.5 font-mono text-xs text-white">{timecode(shownT)}</span>
                {tl.sounds.map((x) => {
                  const a = x.assetId ? audioById.get(x.assetId) : undefined;
                  return a && x.start < total ? <SoundPlayer key={x.id} sound={x} url={localUrl(a.url)} t={shownT} playing={playing} end={total} lane={tl.mix[x.kind]} /> : null;
                })}
              </>
            )}
          </div>

          {/* Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <IconButton icon={playing ? "pause" : "play"} label={playing ? "Pause (Space)" : "Play (Space)"} onClick={togglePlay} disabled={!tl.scenes.length} />
              <span className="font-mono text-sm tabular-nums">
                {timecode(shownT)} / {timecode(total)}
              </span>
              {current >= 0 && (
                <span className="text-xs text-white/45">
                  scene {current + 1}, frame {Math.round((shownT - starts[current]) * FPS)}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {view === "time" && (
                <>
                  <IconButton icon="zoomOut" label="Zoom out" onClick={() => setZoom(px / 1.4)} />
                  <input type="range" min={8} max={400} step={1} value={Math.round(px)} onChange={(e) => setZoom(Number(e.target.value))} aria-label="Zoom" className="w-20" />
                  <IconButton icon="zoomIn" label="Zoom in" onClick={() => setZoom(px * 1.4)} />
                  <IconButton icon="fit" label="Fit to width" onClick={fit} disabled={!total} />
                </>
              )}
              <IconButton icon="music" label="Add a voice-over or music at the playhead" onClick={() => setModal({ step: "sound" })} />
              <IconButton icon="layers" label="Add animated text or graphics over the video at the playhead" onClick={() => setModal({ step: "overlay" })} disabled={tl.overlays.length >= MAX_OVERLAYS} />
              <IconButton icon="cut" label="Split at playhead (S)" onClick={split} disabled={!tl.scenes.length} />
              <div className="flex rounded-md border border-white/15" role="group" aria-label="View">
                <button type="button" aria-label="Scenes view" data-tip="Scenes view" onClick={() => setView("cards")} className={`${tipAt("top")} inline-flex size-8 items-center justify-center ${view === "cards" ? "bg-white/15 text-white" : "text-white/60 hover:text-white"}`}>
                  <Icon name="grid" />
                </button>
                <button type="button" aria-label="Timeline view" data-tip="Timeline view" onClick={() => setView("time")} className={`${tipAt("top")} inline-flex size-8 items-center justify-center ${view === "time" ? "bg-white/15 text-white" : "text-white/60 hover:text-white"}`}>
                  <Icon name="timeline" />
                </button>
                <button type="button" aria-label="Storyboard view" data-tip="Storyboard view" onClick={() => setView("board")} className={`${tipAt("end")} inline-flex size-8 items-center justify-center ${view === "board" ? "bg-white/15 text-white" : "text-white/60 hover:text-white"}`}>
                  <Icon name="board" />
                </button>
              </div>
            </div>
          </div>
          {note && <p className="text-xs text-amber-200">{note}</p>}

          {/* Timeline or scene cards */}
          {view === "time" ? (
            <div ref={scroller} className="relative overflow-x-auto rounded-lg border border-white/10 bg-white/[0.02] px-2 pt-1 select-none">
              <div className="relative h-[184px] shrink-0 cursor-text" style={{ width: Math.max(total, soundEnd, overlayEnd) * px + 70 }} onPointerDown={onTrackDown}>
                {(["voice", "music"] as const).map((kind) => (
                  <div key={kind} className="pointer-events-none absolute right-0 left-0 h-[24px] rounded bg-white/[0.03]" style={{ top: LANE_TOP[kind] }}>
                    <span className="sticky left-0 px-1 text-[10px] leading-[24px] text-white/25">{SOUND_LABEL[kind]}</span>
                  </div>
                ))}
                <div className="pointer-events-none absolute right-0 left-0 h-[24px] rounded bg-white/[0.03]" style={{ top: OVERLAY_TOP }}>
                  <span className="sticky left-0 px-1 text-[10px] leading-[24px] text-white/25">Overlays</span>
                </div>
                {tl.overlays.map((x, k) => {
                  const on = sel?.k === "o" && sel.i === k;
                  return (
                    <div
                      key={x.id}
                      data-ov={k}
                      title={x.prompt}
                      className={`absolute flex h-[24px] cursor-grab items-center overflow-hidden rounded ${on ? "z-20 ring-2 ring-sky-400" : "z-10 ring-1 ring-black/40"} ${x.start >= total ? "opacity-40" : ""}`}
                      style={{ top: OVERLAY_TOP, left: x.start * px, width: Math.max(6, x.d * px - 1), background: OVERLAY_COLOR }}
                    >
                      <Icon name="layers" className="ml-2 size-3 shrink-0 text-white/80" />
                      <span className="truncate px-1.5 text-[11px] text-white/90">{x.name}</span>
                      <span data-ohandle="l" title="Drag to change when it starts" className={`absolute inset-y-0 left-0 w-1.5 cursor-ew-resize ${on ? "bg-white/70" : "bg-white/25"}`} />
                      <span data-ohandle="r" title="Drag to make shorter or longer" className={`absolute inset-y-0 right-0 w-1.5 cursor-ew-resize ${on ? "bg-white/70" : "bg-white/25"}`} />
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
                      className={`absolute flex h-[24px] cursor-grab items-center overflow-hidden rounded ${on ? "z-20 ring-2 ring-sky-400" : "z-10 ring-1 ring-black/40"} ${x.start >= total ? "opacity-40" : ""}`}
                      style={{ top: LANE_TOP[x.kind], left: x.start * px, width: Math.max(6, x.d * px - 1), background: x.assetId ? SOUND_COLOR[x.kind] : STRIPES }}
                    >
                      <Icon name={x.kind === "voice" ? "mic" : "music"} className="ml-2 size-3 shrink-0 text-white/80" />
                      <span className="truncate px-1.5 text-[11px] text-white/90">{x.assetId ? x.name : g?.status === "failed" ? `${SOUND_LABEL[x.kind]} failed` : x.kind === "music" ? "Making the music…" : "Making the voice…"}</span>
                      <span data-shandle="l" title="Drag to trim the start" className={`absolute inset-y-0 left-0 w-1.5 cursor-ew-resize ${on ? "bg-white/70" : "bg-white/25"}`} />
                      <span data-shandle="r" title="Drag to make shorter or longer" className={`absolute inset-y-0 right-0 w-1.5 cursor-ew-resize ${on ? "bg-white/70" : "bg-white/25"}`} />
                    </div>
                  );
                })}
                {ticks.map((k, n) => (
                  <div key={n} className="pointer-events-none absolute border-l border-white/30" style={{ left: k.x, top: k.kind === "major" ? 4 : k.kind === "whole" ? 9 : 11, height: k.kind === "major" ? 10 : k.kind === "whole" ? 5 : 3 }}>
                    {k.label && <span className="absolute -top-0.5 left-1 text-[10px] text-white/45">{k.label}</span>}
                  </div>
                ))}
                {tl.scenes.map((sc, i) => {
                  // Scenes overlap during a transition; each block is drawn up to the middle of the
                  // transition on either side, so neighbours meet there instead of covering each other.
                  const oIn = i > 0 ? overlap(tl, i - 1) : 0;
                  const oOut = i < tl.transitions.length ? overlap(tl, i) : 0;
                  const left = (starts[i] + oIn / 2) * px;
                  const w = (sc.d - oIn / 2 - oOut / 2) * px;
                  const img = thumb(itemOf(sc));
                  const on = sel?.k === "s" && sel.i === i;
                  const bg: CSSProperties =
                    sc.type === "gen"
                      ? { background: STRIPES }
                      : sc.type === "color" || sc.type === "text"
                      ? { background: sc.color }
                      : img
                        ? { backgroundColor: "#222", backgroundImage: `url("${img}")`, backgroundSize: "auto 100%", backgroundRepeat: "repeat-x" }
                        : { background: "#3C3489" };
                  return (
                    <div key={sc.id}>
                      <div
                        data-scene={i}
                        title={sc.name}
                        className={`absolute top-[20px] flex h-[52px] items-center overflow-hidden rounded-md ${on ? "ring-2 ring-sky-400" : "ring-1 ring-black/40"}`}
                        style={{ left, width: Math.max(4, w - 1), zIndex: on ? 20 : i + 1, ...bg }}
                      >
                        {sc.type === "text" && (
                          <span className="truncate px-3 text-xs" style={{ color: sc.textColor }}>
                            {sc.text}
                          </span>
                        )}
                        {!img && (sc.type === "video" || sc.type === "image") && <span className="px-3 text-xs text-white/70">Missing</span>}
                        {sc.type === "gen" && <span className="truncate px-3 text-xs text-white/80">{genLabel(genById.get(sc.generationId), Boolean(sc.startAssetId))}</span>}
                        <span data-handle="l" data-i={i} title="Drag to trim the start" className={`absolute inset-y-0 left-0 w-2 cursor-ew-resize ${on ? "bg-white/70" : "bg-white/25"}`} />
                        <span data-handle="r" data-i={i} title="Drag to make shorter or longer" className={`absolute inset-y-0 right-0 w-2 cursor-ew-resize ${on ? "bg-white/70" : "bg-white/25"}`} />
                      </div>
                      <div className="pointer-events-none absolute top-[76px] truncate text-[11px] text-white/50" style={{ left: left + 2, width: Math.max(0, w - 6) }}>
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
                          className={`pointer-events-none absolute top-[20px] z-[25] h-[52px] border-x border-dashed ${on ? "border-sky-300 bg-sky-300/20" : "border-white/60 bg-white/10"}`}
                          style={{ left: starts[i + 1] * px, width: o * px }}
                        />
                      )}
                    <div className="absolute top-[33px] z-30 w-7" style={{ left: cx - 14 }}>
                      <div
                        data-tr={i}
                        data-tip={`${x.name}${o ? ` · ${o.toFixed(1)}s` : ""}`}
                        className={`${tipAt("top")} block cursor-pointer rounded ${on ? "ring-2 ring-sky-400" : "ring-1 ring-neutral-900"}`}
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
                  className="absolute top-[20px] flex h-[52px] w-11 items-center justify-center rounded-md border border-dashed border-white/30 text-white/60 hover:bg-white/10 hover:text-white"
                  style={{ left: total * px + 10 }}
                >
                  <Icon name="plus" className="size-5" />
                </button>
                <div className="pointer-events-none absolute top-[12px] bottom-1 z-40 w-0.5 -translate-x-1/2 bg-red-500" style={{ left: shownT * px }}>
                  <span className="absolute -top-1.5 -left-1 size-2.5 rounded-full bg-red-500" />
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
                    d.scenes[i] = { id: g.id, type: "image", name: g.name, d: g.d, assetId: g.startAssetId, ...(g.prompt ? { prompt: g.prompt } : {}) };
                })
              }
              onAdd={() => setModal({ step: "pick", type: "image" })}
            />
          ) : (
            <div className="flex items-center gap-1 overflow-x-auto pb-1">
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
                      className={`w-24 rounded-lg border p-1 text-left ${on ? "border-sky-400" : "border-white/15 hover:border-white/40"}`}
                    >
                      <span
                        className="flex h-12 items-center justify-center overflow-hidden rounded bg-cover bg-center text-white/80"
                        style={sc.type === "gen" ? { background: STRIPES } : sc.type === "color" || sc.type === "text" ? { background: sc.color } : img ? { backgroundImage: `url("${img}")` } : { background: "#3C3489" }}
                      >
                        {sc.type === "text" ? (
                          <span className="truncate px-1 text-[10px]" style={{ color: sc.textColor }}>
                            {sc.text}
                          </span>
                        ) : (
                          !img && <Icon name={TYPE_ICON[sc.type]} />
                        )}
                      </span>
                      <span className="mt-1 block truncate text-xs">
                        {i + 1}. {sc.name}
                      </span>
                      <span className="block text-[11px] text-white/40">{sc.d.toFixed(1)}s</span>
                    </button>
                    {i < tl.transitions.length && (
                      <button
                        type="button"
                        aria-label={tl.transitions[i].name}
                        data-tip={tl.transitions[i].name}
                        onClick={() => setSel({ k: "t", i })}
                        className={`${tipAt("top")} rounded p-0.5 ${sel?.k === "t" && sel.i === i ? "ring-2 ring-sky-400" : ""}`}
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
                className={`${tipAt("top")} flex h-[86px] w-12 shrink-0 items-center justify-center rounded-lg border border-dashed border-white/30 text-white/60 hover:bg-white/10 hover:text-white`}
              >
                <Icon name="plus" className="size-5" />
              </button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2 text-xs text-white/60" role="group" aria-label="Lane levels">
            <span className="text-white/40">Levels</span>
            {(
              [
                ["video", "video", "Clips' own sound"],
                ["voice", "mic", "Voice-over lane"],
                ["music", "music", "Music lane"],
              ] as const
            ).map(([lane, icon, label]) => (
              <label key={lane} className="flex items-center gap-2" title={`${label} · double-click to reset`}>
                <button
                  type="button"
                  aria-label={tl.mix[lane] === 0 ? `Unmute: ${label}` : `Mute: ${label}`}
                  data-tip={tl.mix[lane] === 0 ? `Unmute: ${label}` : `Mute: ${label}`}
                  onClick={() => apply((d) => void (d.mix[lane] = d.mix[lane] === 0 ? 1 : 0))}
                  className={`${tipAt("top")} inline-flex size-6 items-center justify-center rounded ${tl.mix[lane] === 0 ? "text-red-400" : "text-white/70 hover:text-white"}`}
                >
                  <Icon name={icon} className="size-4" />
                </button>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={tl.mix[lane]}
                  onChange={(e) => apply((d) => void (d.mix[lane] = Number(e.target.value)))}
                  onDoubleClick={() => apply((d) => void (d.mix[lane] = 1))}
                  aria-label={`${label} level`}
                  className="w-24"
                />
                <span className="w-9 tabular-nums">{Math.round(tl.mix[lane] * 100)}%</span>
              </label>
            ))}
          </div>
          <p className="text-xs text-white/40">
            <Kbd>Space</Kbd> play or pause · <Kbd>←</Kbd> <Kbd>→</Kbd> one frame · <Kbd>Shift</Kbd> + <Kbd>←</Kbd> <Kbd>→</Kbd> ten frames · <Kbd>S</Kbd> split · <Kbd>Delete</Kbd> remove ·{" "}
            {view === "time" ? "drag a scene's edges to trim it · drag a sound to move it · Ctrl or ⌘ + scroll zooms" : view === "board" ? "each image is a shot's first frame: describe the shot, then Animate" : "click a transition to change it"}
          </p>
        </div>

        {/* Sidebar */}
        <aside className="rounded-xl border border-white/10 bg-white/[0.03] p-3 lg:sticky lg:top-6">
          {s && sel ? (
            <div className="space-y-3 text-sm">
              <div>
                <p className="font-medium">
                  Scene {sel.i + 1} · {TYPE_LABEL[s.type]}
                </p>
                <p className="font-mono text-[11px] text-white/45">
                  {timecode(starts[sel.i])} – {timecode(starts[sel.i] + s.d)}
                </p>
                {s.type === "gen" && (
                  <p className={`mt-1 text-xs ${genById.get(s.generationId)?.status === "failed" ? "text-red-400" : "text-white/60"}`}>
                    {genById.get(s.generationId)?.status === "failed"
                      ? s.startAssetId
                        ? `Couldn't be generated: ${genById.get(s.generationId)?.error ?? "it failed"}. In the storyboard, go back to the image and try again.`
                        : `Couldn't be generated: ${genById.get(s.generationId)?.error ?? "it failed"}. Remove it, or pick the transition and generate again.`
                      : s.startAssetId
                        ? "Being animated from its storyboard image. It appears here when it's done."
                        : "Being generated from the last frame before it and the first frame after it. It appears here when it's done."}
                  </p>
                )}
              </div>
              <label className="flex flex-col gap-1 text-xs text-white/60">
                Name
                <input value={s.name} onChange={(e) => update(sel.i, { name: e.target.value.slice(0, 80) })} className="rounded-md border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white" />
              </label>
              <div className="flex flex-col gap-1 text-xs text-white/60">
                Length
                <div className="flex items-center gap-1">
                  <IconButton icon="minus" label="Shorten by half a second" onClick={() => setLength(sel.i, s.d - 0.5)} />
                  <input
                    type="number"
                    min={MIN_SCENE_S}
                    max={MAX_SCENE_S}
                    step={0.1}
                    value={Number(s.d.toFixed(2))}
                    onChange={(e) => Number(e.target.value) > 0 && setLength(sel.i, Number(e.target.value))}
                    aria-label="Length in seconds"
                    className="w-20 rounded-md border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white"
                  />
                  <span>s</span>
                  <IconButton icon="plus" label="Lengthen by half a second" tip="end" onClick={() => setLength(sel.i, s.d + 0.5)} />
                </div>
              </div>
              {s.type === "video" && (
                <label className="flex flex-col gap-1 text-xs text-white/60">
                  <span className="flex justify-between">
                    <span>Clip sound: {Math.round((s.volume ?? 1) * 100)}%</span>
                    <button type="button" onClick={() => update(sel.i, { volume: (s.volume ?? 1) === 0 ? 1 : 0 })} className="text-white/50 hover:text-white">
                      {(s.volume ?? 1) === 0 ? "Unmute" : "Mute"}
                    </button>
                  </span>
                  <input type="range" min={0} max={2} step={0.05} value={s.volume ?? 1} onChange={(e) => update(sel.i, { volume: Number(e.target.value) })} aria-label="Clip sound volume" />
                </label>
              )}
              {s.type === "video" && (
                <label className="flex flex-col gap-1 text-xs text-white/60">
                  Starts this far into the clip (s)
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={Number(s.inS.toFixed(2))}
                    onChange={(e) => update(sel.i, { inS: snapToFrame(Math.max(0, Number(e.target.value) || 0)) })}
                    className="w-24 rounded-md border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white"
                  />
                  {sMedia?.durationS != null && s.inS + s.d > sMedia.durationS && <span className="text-amber-200">The clip is {sMedia.durationS} s long; its last frame holds after that.</span>}
                </label>
              )}
              {s.type === "image" && (
                <label className="flex flex-col gap-1 text-xs text-white/60">
                  Camera move
                  <select
                    value={s.effect ?? ""}
                    onChange={(e) => update(sel.i, { effect: (e.target.value || undefined) as ImageEffect | undefined })}
                    className="rounded-md border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white"
                  >
                    <option value="">None (still)</option>
                    {IMAGE_EFFECTS.map((e) => (
                      <option key={e}>{e}</option>
                    ))}
                  </select>
                </label>
              )}
              {s.type === "text" && (
                <label className="flex flex-col gap-1 text-xs text-white/60">
                  Title
                  <textarea value={s.text} onChange={(e) => update(sel.i, { text: e.target.value.slice(0, 200) })} rows={2} className="resize-y rounded-md border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white" />
                </label>
              )}
              {(s.type === "color" || s.type === "text") && (
                <div className="flex gap-3 text-xs text-white/60">
                  <label className="flex flex-col gap-1">
                    Background
                    <input type="color" value={s.color} onChange={(e) => update(sel.i, { color: e.target.value })} className="h-8 w-14 rounded border border-white/15 bg-transparent" />
                  </label>
                  {s.type === "text" && (
                    <label className="flex flex-col gap-1">
                      Text
                      <input type="color" value={s.textColor} onChange={(e) => update(sel.i, { textColor: e.target.value })} className="h-8 w-14 rounded border border-white/15 bg-transparent" />
                    </label>
                  )}
                </div>
              )}
              {/* One line, always: small icon buttons that never wrap. */}
              <div className="flex flex-nowrap items-center justify-between gap-1 border-t border-white/10 pt-3">
                <IconButton icon="cut" label="Split at playhead (S)" onClick={split} />
                {(s.type === "video" || s.type === "image") && (
                  <IconButton icon="replace" label={`Replace the ${s.type}`} onClick={() => setModal({ step: "pick", type: s.type as "video" | "image", replace: sel.i })} />
                )}
                <IconButton icon="left" label="Move earlier" onClick={() => move(sel.i, -1)} disabled={sel.i === 0} />
                <IconButton icon="right" label="Move later" onClick={() => move(sel.i, 1)} disabled={sel.i === tl.scenes.length - 1} />
                <IconButton icon="copy" label="Duplicate" tip="end" onClick={() => duplicate(sel.i)} />
                <IconButton icon="trash" label="Remove" tip="end" variant="danger" onClick={() => remove(sel.i)} />
              </div>
            </div>
          ) : ov && sel ? (
            <OverlayPanel
              key={ov.id}
              overlay={ov}
              total={total}
              canDuplicate={tl.overlays.length < MAX_OVERLAYS}
              onUpdate={(patch) => updateOverlay(sel.i, patch)}
              onPlayhead={() => updateOverlay(sel.i, { start: snapToFrame(shownT) })}
              onDuplicate={() => apply((d) => void d.overlays.splice(sel.i + 1, 0, { ...d.overlays[sel.i], id: newId(), start: snapToFrame(d.overlays[sel.i].start + d.overlays[sel.i].d) }))}
              onRemove={() => removeOverlay(sel.i)}
              onChange={(change) => overlayRequest("PATCH", { index: sel.i, change })}
            />
          ) : so && sel ? (
            <div className="space-y-3 text-sm">
              <div>
                <p className="font-medium">{SOUND_LABEL[so.kind]}</p>
                <p className="font-mono text-[11px] text-white/45">
                  {timecode(so.start)} – {timecode(so.start + so.d)}
                </p>
                {!so.assetId && (
                  <p className={`mt-1 text-xs ${soGen?.status === "failed" ? "text-red-400" : "text-white/60"}`}>
                    {soGen?.status === "failed" ? `The voice couldn't be made: ${soGen.error ?? "it failed"}. Remove it and try again.` : "The voice is being made. It plays here when it's done."}
                  </p>
                )}
                {so.start >= total && <p className="mt-1 text-xs text-amber-200">It starts after the video ends, so it won&apos;t be heard.</p>}
              </div>
              <label className="flex flex-col gap-1 text-xs text-white/60">
                Name
                <input value={so.name} onChange={(e) => updateSound(sel.i, { name: e.target.value.slice(0, 80) })} className="rounded-md border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white" />
              </label>
              <div className="flex rounded-md border border-white/15 text-xs" role="group" aria-label="Kind of sound">
                {(["voice", "music"] as const).map((kind) => (
                  <button key={kind} type="button" onClick={() => updateSound(sel.i, { kind })} className={`flex-1 px-2 py-1.5 ${so.kind === kind ? "bg-white/15 text-white" : "text-white/60 hover:text-white"}`}>
                    {SOUND_LABEL[kind]}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs text-white/60">
                <label className="flex flex-col gap-1">
                  Starts at (s)
                  <input type="number" min={0} step={0.1} value={Number(so.start.toFixed(2))} onChange={(e) => updateSound(sel.i, { start: snapToFrame(Math.max(0, Number(e.target.value) || 0)) })} className="rounded-md border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white" />
                </label>
                <label className="flex flex-col gap-1">
                  Length (s)
                  <input type="number" min={0.1} step={0.1} value={Number(so.d.toFixed(2))} onChange={(e) => Number(e.target.value) > 0 && updateSound(sel.i, { d: Math.max(0.1, snapToFrame(Number(e.target.value))) })} className="rounded-md border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white" />
                </label>
                <label className="col-span-2 flex flex-col gap-1">
                  Starts this far into the audio (s)
                  <input type="number" min={0} step={0.1} value={Number(so.inS.toFixed(2))} onChange={(e) => updateSound(sel.i, { inS: snapToFrame(Math.max(0, Number(e.target.value) || 0)) })} className="w-24 rounded-md border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white" />
                </label>
              </div>
              <label className="flex flex-col gap-1 text-xs text-white/60">
                Volume: {Math.round(so.volume * 100)}%
                <input type="range" min={0} max={2} step={0.05} value={so.volume} onChange={(e) => updateSound(sel.i, { volume: Number(e.target.value) })} />
              </label>
              <div className="grid grid-cols-2 gap-2 text-xs text-white/60">
                <label className="flex flex-col gap-1">
                  Fade in (s)
                  <input type="number" min={0} max={10} step={0.1} value={so.fadeIn} onChange={(e) => updateSound(sel.i, { fadeIn: Math.min(10, Math.max(0, Number(e.target.value) || 0)) })} className="rounded-md border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white" />
                </label>
                <label className="flex flex-col gap-1">
                  Fade out (s)
                  <input type="number" min={0} max={10} step={0.1} value={so.fadeOut} onChange={(e) => updateSound(sel.i, { fadeOut: Math.min(10, Math.max(0, Number(e.target.value) || 0)) })} className="rounded-md border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white" />
                </label>
              </div>
              <div className="flex flex-nowrap items-center justify-between gap-1 border-t border-white/10 pt-3">
                <IconButton icon="playhead" label="Start it at the playhead" onClick={() => updateSound(sel.i, { start: snapToFrame(shownT) })} />
                <IconButton icon="copy" label="Duplicate" onClick={() => apply((d) => void d.sounds.splice(sel.i + 1, 0, { ...d.sounds[sel.i], id: newId(), start: snapToFrame(d.sounds[sel.i].start + d.sounds[sel.i].d) }))} disabled={tl.sounds.length >= MAX_SOUNDS} />
                <IconButton icon="trash" label="Remove" tip="end" variant="danger" onClick={() => removeSound(sel.i)} />
              </div>
            </div>
          ) : tr && sel ? (
            <div className="space-y-3 text-sm">
              <div>
                <p className="font-medium">
                  Transition: scene {sel.i + 1} → {sel.i + 2}
                </p>
                <p className="text-xs text-white/45">{tr.name}</p>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {TRANSITIONS.map((x, k) => (
                  <button
                    key={x.name}
                    type="button"
                    aria-label={x.name}
                    data-tip={x.name}
                    onClick={() => apply((d) => void (d.transitions[sel.i] = { name: x.name, d: x.name === "Cut" ? 0 : d.transitions[sel.i].d || 0.8 }))}
                    className={`${tipAt(k % 3 === 2 ? "end" : "top")} flex justify-center rounded-md border p-1 ${x.name === tr.name ? "border-sky-400" : "border-white/10 hover:border-white/40"}`}
                  >
                    <TransitionIcon name={x.name} width={56} />
                  </button>
                ))}
              </div>
              {tr.name !== "Cut" && (
                <label className="flex flex-col gap-1 text-xs text-white/60">
                  Length: {tr.d.toFixed(1)} s{overlap(tl, sel.i) < tr.d && ` (${overlap(tl, sel.i).toFixed(1)} s fits these scenes)`}
                  <input type="range" min={0.2} max={2} step={0.1} value={tr.d} onChange={(e) => apply((d) => void (d.transitions[sel.i].d = Number(e.target.value)))} />
                </label>
              )}
              <BridgeForm
                key={sel.i}
                models={bridgeModels}
                resolution={tl.resolution}
                blocked={tl.scenes[sel.i]?.type === "gen" || tl.scenes[sel.i + 1]?.type === "gen" ? "Wait for the generated scene next to it to finish first." : null}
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
            </div>
          ) : (
            <p className="text-sm text-white/50">Select a scene, transition or sound to edit it. Add screens with the + at the end of the timeline, and voice-overs or music with the note button.</p>
          )}
        </aside>
      </div>

      <div className="space-y-2">
        <p className="text-sm text-white/60">Renders</p>
        {renderItems.length === 0 ? (
          <p className="text-sm text-white/40">None yet. Render to make the video; it&apos;s also saved to the library.</p>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {renderItems.map((g) => (
              <GenerationCard key={g.id} g={g} />
            ))}
          </ul>
        )}
      </div>

      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="Add a screen" onPointerDown={(e) => e.target === e.currentTarget && setModal(null)}>
          {modal.step === "menu" ? (
            <div className="space-y-3 rounded-xl border border-white/15 bg-neutral-900 p-4">
              <div className="flex items-center justify-between gap-6">
                <p className="font-medium">Add a screen</p>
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
                  className={`${tipAt("end")} flex size-16 items-center justify-center rounded-lg border border-white/15 text-white/80 hover:bg-white/10 hover:text-white`}
                >
                  <Icon name="sparkles" className="size-6" />
                </a>
              </div>
              <p className="text-xs text-white/40">Added at the end. Generated clips show up under Video once they finish.</p>
            </div>
          ) : modal.step === "overlay" ? (
            <OverlayForm at={snapToFrame(shownT >= total - 1 / FPS ? 0 : shownT)} onClose={() => setModal(null)} onSubmit={(body) => overlayRequest("POST", body)} />
          ) : modal.step === "sound" ? (
            <SoundPicker items={allAudio} voiceModels={voiceModels} musicEngines={musicEngines} videoS={total} at={snapToFrame(shownT >= total - 1 / FPS ? 0 : shownT)} onPick={addSound} onUpload={uploadAudio} onVoice={makeVoice} onMusic={makeMusic} onClose={() => setModal(null)} onRefresh={() => router.refresh()} />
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

function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-white/20 bg-white/5 px-1 font-mono text-[10px] text-white/70">{children}</kbd>;
}

function MenuTile({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} data-tip={label} onClick={onClick} className={`${tipAt("top")} flex size-16 items-center justify-center rounded-lg border border-white/15 text-white/80 hover:bg-white/10 hover:text-white`}>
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
      <div className="flex max-h-[85vh] w-full max-w-xl flex-col gap-3 rounded-xl border border-white/15 bg-neutral-900 p-4">
        <div className="flex items-center gap-2">
          <IconButton icon="back" label="Back to the videos" tip="bottom" variant="ghost" onClick={() => setAnim(null)} />
          <p className="line-clamp-1 flex-1 font-medium">{anim.label}</p>
        </div>
        <ul className="space-y-1 overflow-y-auto">
          <li>
            <button type="button" onClick={() => onPick(anim)} className="flex w-full items-center justify-between gap-3 rounded-lg border border-white/10 px-3 py-2 text-left text-sm hover:border-white/40">
              <span>Whole video</span>
              <span className="font-mono text-xs text-white/45">{anim.durationS != null ? `${anim.durationS}s` : ""}</span>
            </button>
          </li>
          {anim.scenes.map((sc, k) => (
            <li key={k}>
              <button type="button" onClick={() => onPick(anim, sc)} className="flex w-full items-center justify-between gap-3 rounded-lg border border-white/10 px-3 py-2 text-left text-sm hover:border-white/40">
                <span className="line-clamp-1">
                  {k + 1}. {sc.title || "Scene"}
                </span>
                <span className="shrink-0 font-mono text-xs text-white/45">
                  {sc.start.toFixed(1)}–{sc.end.toFixed(1)}s
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  return (
    <div className="flex max-h-[85vh] w-full max-w-3xl flex-col gap-3 rounded-xl border border-white/15 bg-neutral-900 p-4">
      <div className="flex items-center gap-2">
        <IconButton icon="back" label={replacing ? "Close" : "Back"} tip="bottom" variant="ghost" onClick={onBack} />
        <p className="flex-1 font-medium">{replacing ? `Replace with ${type === "image" ? "an image" : "a video"}` : `Add ${type === "image" ? "an image" : "a video"}`}</p>
        {type === "image" && (
          <>
            <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => e.target.files?.[0] && onUpload(e.target.files[0])} />
            <IconButton icon="upload" label="Upload an image" tip="bottom" onClick={() => file.current?.click()} />
          </>
        )}
        <IconButton icon="refresh" label="Refresh the library" tip="bottom" onClick={onRefresh} />
      </div>
      <div role="tablist" className="flex gap-1 text-sm">
        {(["library", "stock"] as const).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={source === k}
            onClick={() => setSource(k)}
            className={`rounded-md px-3 py-1 ${source === k ? "bg-white/15 text-white" : "text-white/60 hover:bg-white/10 hover:text-white"}`}
          >
            {k === "library" ? "Your library" : `Stock ${type === "image" ? "photos" : "videos"}`}
          </button>
        ))}
      </div>
      {source === "stock" ? (
        <StockSearch kind={type === "image" ? "photo" : "video"} orientation={orientation} onPicked={onStock} />
      ) : items.length === 0 ? (
        <p className="text-sm text-white/50">No {type}s in the library yet.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-4">
          {items.map((m) => (
            <li key={m.id}>
              <button type="button" onClick={() => (m.scenes?.length ? setAnim(m) : onPick(m))} className="w-full space-y-1 rounded-lg border border-white/10 p-1 text-left hover:border-white/40">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={thumb(m) ?? m.url} alt="" loading="lazy" className="aspect-video w-full rounded bg-black object-cover" />
                <span className="line-clamp-1 text-xs text-white/70">{m.label}</span>
                <span className="flex gap-2 text-[11px] text-white/40">
                  {m.durationS != null && <span>{m.durationS}s</span>}
                  {m.scenes?.length ? <span className="text-sky-300">{m.scenes.length} scenes ›</span> : null}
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
    if (video.current) video.current.volume = Math.max(0, Math.min(1, volume));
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
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-white/80" style={{ background: STRIPES }}>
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
  if (!item) return <div className="absolute inset-0 flex items-center justify-center text-sm text-white/50">This {scene.type} is no longer in the library</div>;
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
  if (!model) return <p className="border-t border-white/10 pt-3 text-xs text-white/45">{empty}</p>;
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
  const field = "rounded-md border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white";
  return (
    <div className="space-y-2 border-t border-white/10 pt-3 text-xs text-white/60">
      <p className="text-sm font-medium text-white">{title}</p>
      {blurb && <p>{blurb}</p>}
      {blocked ? (
        <p className="text-amber-200">{blocked}</p>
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
                <input type="checkbox" checked={audio} onChange={(e) => setAudio(e.target.checked)} /> Sound
              </label>
            )}
            <span className="ml-auto">≈ {formatUsd(estimate)}</span>
            <IconButton
              icon="sparkles"
              label={busy ? "Starting…" : prompt.trim() ? `${action} (≈ ${formatUsd(estimate)})` : "Describe the scene first"}
              tip="end"
              variant="primary"
              onClick={go}
              disabled={busy || !prompt.trim()}
            />
          </div>
          {caps.startImageNote && <p className="text-white/40">{caps.startImageNote}</p>}
          {error && (
            <p role="alert" className="text-red-400">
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
          className="min-w-0 flex-1 rounded-lg border border-white/15 bg-black/30 px-3 py-1.5 text-sm"
        />
        <button disabled={busy || !q.trim()} className="rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-black disabled:opacity-40">
          {busy && page === 1 ? "Searching…" : "Search"}
        </button>
      </form>
      {error && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
      {searched && !error && items.length === 0 && <p className="text-sm text-white/50">Nothing found. Try other words.</p>}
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
                  className="relative w-full space-y-1 rounded-lg border border-white/10 p-1 text-left hover:border-white/40 disabled:opacity-60"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={it.thumb} alt="" loading="lazy" className="aspect-video w-full rounded bg-black object-cover" />
                  <span className="line-clamp-1 text-xs text-white/70">{it.alt}</span>
                  <span className="flex justify-between gap-2 text-[11px] text-white/40">
                    <span className="truncate">by {it.author}</span>
                    {it.durationS != null && <span>{it.durationS}s</span>}
                  </span>
                  {importing === it.id && <span className="absolute inset-1 flex items-center justify-center rounded bg-black/60 text-xs">Adding…</span>}
                </button>
              </li>
            ))}
          </ul>
          {more && (
            <button type="button" disabled={busy} onClick={() => search(page + 1)} className="w-full rounded-lg border border-white/15 py-1.5 text-sm hover:bg-white/10 disabled:opacity-40">
              {busy ? "Loading…" : "More"}
            </button>
          )}
        </div>
      )}
      <p className="text-[11px] text-white/40">
        From{" "}
        <a href="https://www.pexels.com" target="_blank" rel="noreferrer" className="underline hover:text-white">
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
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {tl.scenes.map((sc, i) => {
        const img = thumb(itemOf(sc));
        const g = sc.type === "gen" ? genById.get(sc.generationId) : undefined;
        const on = sel === i;
        return (
          <li key={sc.id} className={`space-y-2 rounded-xl border p-2 ${on ? "border-sky-400" : "border-white/10"}`}>
            <button type="button" onClick={() => onSelect(i)} className="block w-full text-left">
              <span
                className="flex w-full items-center justify-center overflow-hidden rounded-lg bg-cover bg-center text-white/80"
                style={{
                  aspectRatio: aspect,
                  ...(sc.type === "gen" ? { background: STRIPES } : sc.type === "color" || sc.type === "text" ? { background: sc.color } : img ? { backgroundImage: `url("${img}")` } : { background: "#3C3489" }),
                }}
              >
                {sc.type === "text" ? (
                  <span className="truncate px-2 text-sm" style={{ color: sc.textColor }}>
                    {sc.text}
                  </span>
                ) : sc.type === "gen" ? (
                  <span className="px-2 text-center text-xs">{genLabel(g, Boolean(sc.startAssetId))}</span>
                ) : (
                  !img && <Icon name={TYPE_ICON[sc.type]} className="size-6" />
                )}
              </span>
              <span className="mt-1 flex justify-between gap-2 text-xs">
                <span className="truncate">
                  {i + 1}. {sc.name}
                </span>
                <span className="shrink-0 text-white/45">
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
              <div className="space-y-1 text-xs text-white/55">
                {sc.prompt && <p className="line-clamp-3">{sc.prompt}</p>}
                {g?.status === "failed" && (
                  <>
                    <p className="text-red-400">{g.error ?? "It failed."}</p>
                    {sc.startAssetId && (
                      <button type="button" onClick={() => onBackToImage(i)} className="rounded-md border border-white/15 px-2 py-1 text-white hover:bg-white/10">
                        Back to the image
                      </button>
                    )}
                  </>
                )}
              </div>
            ) : (
              sc.prompt && <p className="line-clamp-3 text-xs text-white/55">{sc.prompt}</p>
            )}
          </li>
        );
      })}
      <li>
        <button
          type="button"
          onClick={onAdd}
          className="flex w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/30 text-sm text-white/60 hover:bg-white/10 hover:text-white"
          style={{ aspectRatio: aspect }}
        >
          <Icon name="plus" className="size-6" />
          Add a frame
          <span className="text-xs text-white/40">an image from your library, stock or an upload</span>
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
    a.volume = Math.max(0, Math.min(1, sound.volume * lane * fade));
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
  onUpload: (f: File) => Promise<string | null>;
  onVoice: (body: { text: string; voiceModelId: string; voice: string }) => Promise<string | null>;
  onMusic: (body: MusicBody) => Promise<string | null>;
  onClose: () => void;
  onRefresh: () => void;
}) {
  const [tab, setTab] = useState<"voice" | "music" | "library">(voiceModels.length ? "voice" : "library");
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
    <div className="flex max-h-[85vh] w-full max-w-2xl flex-col gap-3 rounded-xl border border-white/15 bg-neutral-900 p-4">
      <div className="flex items-center gap-2">
        <p className="flex-1 font-medium">Add a sound at {timecode(at)}</p>
        <input ref={file} type="file" accept="audio/mpeg,audio/mp3,audio/wav,audio/x-wav,.mp3,.wav" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
        <IconButton icon="upload" label={busy ? "Uploading…" : "Upload audio (MP3 or WAV)"} tip="bottom" onClick={() => file.current?.click()} disabled={busy} />
        <IconButton icon="refresh" label="Refresh the library" tip="bottom" onClick={onRefresh} />
        <IconButton icon="x" label="Close (Esc)" tip="bottom" variant="ghost" onClick={onClose} />
      </div>
      <div role="tablist" className="flex gap-1 text-sm">
        {(["voice", "music", "library"] as const).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`rounded-md px-3 py-1 ${tab === k ? "bg-white/15 text-white" : "text-white/60 hover:bg-white/10 hover:text-white"}`}>
            {k === "voice" ? "Voice from a script" : k === "music" ? "Music to a brief" : "Your library"}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
      {tab === "music" ? (
        <MusicForm engines={musicEngines} videoS={Math.max(1, Math.round(videoS - at))} onMusic={onMusic} />
      ) : tab === "voice" ? (
        voiceModels.length === 0 ? (
          <p className="text-sm text-white/50">No voice models are switched on. Add an ElevenLabs or fal key on the Keys page.</p>
        ) : (
          <div className="space-y-3">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, maxChars))}
              rows={5}
              placeholder="What the voice says…"
              aria-label="Voice-over script"
              className="w-full resize-y rounded-md border border-white/15 bg-black/30 px-3 py-2 text-sm"
            />
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {voiceModels.length > 1 && (
                <select
                  value={voiceModelId}
                  onChange={(e) => {
                    setVoiceModelId(e.target.value);
                    setVoice(voiceModels.find((m) => m.id === e.target.value)?.capabilities.voices?.[0]?.id ?? "");
                  }}
                  aria-label="Voice model"
                  className="rounded-md border border-white/15 bg-black/30 px-2 py-1.5"
                >
                  {voiceModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              )}
              <select value={voice} onChange={(e) => setVoice(e.target.value)} aria-label="Voice" className="rounded-md border border-white/15 bg-black/30 px-2 py-1.5">
                {(model?.capabilities.voices ?? []).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
              <VoicePreview voiceModelId={voiceModelId} voice={voice} />
              <span className="ml-auto text-xs text-white/40">
                {text.length}/{maxChars}
              </span>
            </div>
            <button type="button" onClick={make} disabled={busy || !text.trim() || !voice} className="rounded-md bg-white px-3 py-1.5 text-sm font-medium text-black disabled:opacity-40">
              {busy ? "Starting…" : `Make the voice-over (≈ ${formatUsd(micros)})`}
            </button>
            <p className="text-xs text-white/40">It goes on the voice-over lane at the playhead, and into the library.</p>
          </div>
        )
      ) : items.length === 0 ? (
        <p className="text-sm text-white/50">No audio in the library yet. Upload an MP3 or WAV, or make a voice from a script.</p>
      ) : (
        <ul className="space-y-1 overflow-y-auto">
          {items.map((m) => (
            <li key={m.id} className="flex items-center gap-2 rounded-lg border border-white/10 px-2 py-1.5">
              <span className="min-w-0 flex-1">
                <span className="line-clamp-1 text-sm">{m.label}</span>
                <span className="text-[11px] text-white/40">{m.durationS != null ? `${m.durationS}s` : ""}</span>
              </span>
              <audio src={m.url} controls preload="none" className="h-8 w-48" />
              <IconButton icon="mic" label="Add as a voice-over" onClick={() => onPick(m, "voice")} />
              <IconButton icon="music" label="Add as music" tip="end" onClick={() => onPick(m, "music")} />
            </li>
          ))}
        </ul>
      )}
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
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
      <textarea
        value={brief}
        onChange={(e) => setBrief(e.target.value.slice(0, 500))}
        rows={3}
        placeholder="Genre, mood, instruments, tempo… e.g. warm lo-fi hip hop, soft piano, 80 bpm"
        aria-label="Music brief"
        className="w-full resize-y rounded-md border border-white/15 bg-black/30 px-3 py-2 text-sm"
      />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <select value={engine} onChange={(e) => setEngine(e.target.value as MusicBody["engine"])} aria-label="Music engine" className="rounded-md border border-white/15 bg-black/30 px-2 py-1.5">
          <option value="suno">Suno V6</option>
          <option value="elevenlabs">ElevenLabs Music (instrumental)</option>
        </select>
        <label className="flex items-center gap-1.5 text-white/70">
          Length
          <input type="number" min={lim.min} max={lim.max} value={lengthS} onChange={(e) => setLengthS(Number(e.target.value))} disabled={freeLength} aria-label="Length in seconds" className="w-20 rounded-md border border-white/15 bg-black/30 px-2 py-1.5 disabled:opacity-40" />
          s
        </label>
        {suno && (
          <label className="flex items-center gap-1.5 text-white/70">
            <input type="checkbox" checked={vocals} onChange={(e) => setVocals(e.target.checked)} />
            Vocals
          </label>
        )}
      </div>
      {suno && (
        <input value={title} onChange={(e) => setTitle(e.target.value.slice(0, 80))} placeholder="Title (optional)" aria-label="Song title" className="w-full rounded-md border border-white/15 bg-black/30 px-3 py-1.5 text-sm" />
      )}
      {suno && vocals && (
        <textarea
          value={lyrics}
          onChange={(e) => setLyrics(e.target.value.slice(0, 5000))}
          rows={5}
          placeholder="Lyrics (optional: leave empty and Suno writes them from the brief)"
          aria-label="Lyrics"
          className="w-full resize-y rounded-md border border-white/15 bg-black/30 px-3 py-2 text-sm"
        />
      )}
      {missingKey && (
        <p className="text-sm text-amber-200">
          {suno ? "Suno needs a sunoapi.org API key." : "ElevenLabs Music needs a fal key."}{" "}
          <a href="/keys" className="underline">
            Add it on the Keys page
          </a>
          .
        </p>
      )}
      <button type="button" onClick={make} disabled={busy || missingKey || brief.trim().length < 3} className="rounded-md bg-white px-3 py-1.5 text-sm font-medium text-black disabled:opacity-40">
        {busy ? "Starting…" : `Make the music (≈ ${formatUsd(micros)})`}
      </button>
      <p className="text-xs text-white/40">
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
    <div className="w-full max-w-md space-y-3 rounded-xl border border-white/15 bg-neutral-900 p-4">
      <div className="flex items-center justify-between">
        <p className="font-medium">Text or graphics over the video</p>
        <IconButton icon="x" label="Close" tip="end" variant="ghost" onClick={onClose} />
      </div>
      <textarea
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        rows={4}
        maxLength={2000}
        autoFocus
        placeholder="e.g. A lower third that slides in from the left: “Maria Lopez — Head of Design”, white text on a deep blue bar"
        className="w-full rounded-md border border-white/15 bg-black/30 px-2 py-1.5 text-sm"
      />
      <div className="flex items-center gap-3 text-xs text-white/60">
        <label className="flex items-center gap-2">
          Length (s)
          <input type="number" min={0.5} max={MAX_SCENE_S} step={0.5} value={length} onChange={(e) => setLength(Math.min(MAX_SCENE_S, Math.max(0.5, Number(e.target.value) || 4)))} className="w-20 rounded-md border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white" />
        </label>
        <span>Starts at {timecode(at)}</span>
      </div>
      {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-white/40">{busy ? "Claude is writing it. This usually takes under a minute." : "Free: written by Claude on your plan."}</p>
        <IconButton icon="sparkles" label={busy ? "Writing the overlay…" : "Write the overlay"} tip="end" variant="primary" onClick={go} disabled={busy || prompt.trim().length < 3} />
      </div>
    </div>
  );
}

function OverlayPanel({
  overlay,
  total,
  canDuplicate,
  onUpdate,
  onPlayhead,
  onDuplicate,
  onRemove,
  onChange,
}: {
  overlay: Overlay;
  total: number;
  canDuplicate: boolean;
  onUpdate: (patch: Partial<Overlay>) => void;
  onPlayhead: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onChange: (change: string) => Promise<string | null>;
}) {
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
  return (
    <div className="space-y-3 text-sm">
      <div>
        <p className="font-medium">Overlay</p>
        <p className="font-mono text-[11px] text-white/45">
          {timecode(overlay.start)} – {timecode(overlay.start + overlay.d)}
        </p>
        {overlay.start >= total && <p className="mt-1 text-xs text-amber-200">It starts after the video ends, so it won&apos;t be seen.</p>}
      </div>
      <label className="flex flex-col gap-1 text-xs text-white/60">
        Name
        <input value={overlay.name} onChange={(e) => onUpdate({ name: e.target.value.slice(0, 80) })} className="rounded-md border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white" />
      </label>
      <div className="grid grid-cols-2 gap-2 text-xs text-white/60">
        <label className="flex flex-col gap-1">
          Starts at (s)
          <input type="number" min={0} step={0.1} value={Number(overlay.start.toFixed(2))} onChange={(e) => onUpdate({ start: snapToFrame(Math.max(0, Number(e.target.value) || 0)) })} className="rounded-md border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white" />
        </label>
        <label className="flex flex-col gap-1">
          Length (s)
          <input type="number" min={0.5} max={MAX_SCENE_S} step={0.1} value={Number(overlay.d.toFixed(2))} onChange={(e) => Number(e.target.value) > 0 && onUpdate({ d: Math.min(MAX_SCENE_S, Math.max(0.5, snapToFrame(Number(e.target.value)))) })} className="rounded-md border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white" />
        </label>
      </div>
      <p className="text-xs whitespace-pre-wrap text-white/50">{overlay.prompt}</p>
      <label className="flex flex-col gap-1 text-xs text-white/60">
        Change it
        <textarea value={change} onChange={(e) => setChange(e.target.value)} rows={3} maxLength={2000} placeholder="e.g. Make the bar red and the text larger" className="rounded-md border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white" />
      </label>
      {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-white/40">{busy ? "Claude is changing it…" : "Changing the length? Ask Claude to retime it too."}</span>
        <IconButton icon="sparkles" label={busy ? "Changing the overlay…" : "Change with Claude"} tip="end" onClick={go} disabled={busy || change.trim().length < 3} />
      </div>
      <div className="flex flex-nowrap items-center justify-between gap-1 border-t border-white/10 pt-3">
        <IconButton icon="playhead" label="Start it at the playhead" onClick={onPlayhead} />
        <IconButton icon="copy" label="Duplicate" onClick={onDuplicate} disabled={!canDuplicate} />
        <IconButton icon="trash" label="Remove" tip="end" variant="danger" onClick={onRemove} />
      </div>
    </div>
  );
}
