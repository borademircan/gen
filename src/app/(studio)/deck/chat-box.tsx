"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon, cn, type IconName } from "@/components/ui";
import type { AssetView, GenerationView } from "@/lib/generations";
import { estimateImageMicros, estimateVideoMicros, formatUsd, IMAGE_ASPECT_LABELS, IMAGE_SIZE_LABELS, IMAGE_SIZES, MICROS, SUNO_EST_MICROS, type ImageSize } from "@/lib/pricing";
import { animationSoundRequest, initialAnimationSound } from "../video/animation-sound";
import { postGeneration } from "../use-generation-streams";
import { Menu, useMenu, type MenuItem } from "./menu";
import type { AssistantState } from "../assistant-panel";
import type { ChatData, DeckCharacter, DeckModel } from "./types";

// ---------- Values and fields ----------

type Val = string | number | boolean | AssetView | null | undefined;
type Vals = Record<string, Val>;
const str = (v: Vals, k: string) => (typeof v[k] === "string" ? (v[k] as string) : "");
const num = (v: Vals, k: string) => (typeof v[k] === "number" ? (v[k] as number) : Number(v[k]) || 0);
/** Outside the component, so the React compiler sees no clock read during render. */
const now = () => Date.now();
const asset = (v: Vals, k: string) => (v[k] && typeof v[k] === "object" ? (v[k] as AssetView) : null);

type Opt = { value: string; label: string; short?: string; glyph?: ReactNode; note?: string };
type SelField = { t: "sel"; id: string; label: string; icon: IconName; opts: Opt[]; def?: string; tip?: string };
type TogField = { t: "tog"; id: string; label: string; icon: IconName; def: boolean; tip?: string };
type RangeField = { t: "range"; id: string; label: string; icon: IconName; min: number; max: number; step: number; def: number; fmt: (n: number) => string };
type SlotField = { t: "slot"; id: string; label: string; media: "image" | "audio"; optional?: boolean; tip?: string };
type TextField = { t: "text"; id: string; label: string; ph: string; max: number; main?: boolean; optional?: boolean; multi?: boolean; required?: boolean };
type Field = SelField | TogField | RangeField | SlotField | TextField;

const sel = (id: string, label: string, icon: IconName, opts: Opt[], o: { def?: string; tip?: string } = {}): SelField => ({ t: "sel", id, label, icon, opts, ...o });
const text = (id: string, label: string, ph: string, max: number, o: Omit<Partial<TextField>, "t"> = {}): TextField => ({ t: "text", id, label, ph, max, ...o });

/** A small box drawn in the picture's shape (1:1, 16:9…), at most 12 px on its long side. */
function shapeGlyph(w: number, h: number) {
  const k = 12 / Math.max(w, h);
  return <span aria-hidden="true" className="inline-block shrink-0 rounded-[2px] border-[1.5px] border-ink-muted" style={{ width: Math.max(5, Math.round(w * k)), height: Math.max(5, Math.round(h * k)) }} />;
}
function ratioGlyph(r: string) {
  const m = /(\d+):(\d+)/.exec(r);
  return m ? shapeGlyph(+m[1], +m[2]) : undefined;
}
function personGlyph(name: string, url?: string | null) {
  // eslint-disable-next-line @next/next/no-img-element -- tiny thumbnail from our own /media route
  if (url) return <img src={url} alt="" className="size-4 shrink-0 rounded-full object-cover" />;
  return (
    <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center rounded-full bg-brand-mist text-[9px] font-semibold text-canvas">
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}
/** Shorter model names for the settings line; the full name is in its tooltip and menu. */
const shortModel = (n: string) =>
  n
    .replace(/^FLUX\.1 /, "FLUX ")
    .replace(/^ElevenLabs /, "EL ")
    .replace(/ \(Claude\)$/, "")
    .replace(/ Standard$/, "")
    .replace(/ \[pro\]/, " Pro");

function ago(iso: string) {
  const s = Math.max(0, (now() - new Date(iso).getTime()) / 1000);
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  return `${Math.floor(s / 86400)} d`;
}

const modelOpts = (ms: DeckModel[], note: (m: DeckModel) => string): Opt[] =>
  ms.map((m) => ({ value: m.id, label: m.name, short: shortModel(m.name), note: note(m) + (m.tier === "premium" ? " · premium" : "") }));

// ---------- What each type needs ----------

type Ctx = { data: ChatData };
type Result = { ok: true; generation?: GenerationView; note: string; go?: string } | { ok: false; error: string };

export type TypeKey = "image" | "video" | "talk" | "voice" | "music" | "character" | "avatar" | "edit" | "vstudio" | "apps" | "canvas";
type TypeDef = {
  key: TypeKey;
  name: string;
  icon: IconName;
  sd: string;
  desc: string;
  tip: string;
  fields: (v: Vals, d: ChatData) => Field[];
  price?: (v: Vals, d: ChatData) => string | null;
  action: (v: Vals) => string;
  /** Shown in place of a prompt when the type has none. */
  hint?: string;
  submit: (v: Vals, ctx: Ctx) => Promise<Result>;
};

const usableImageModels = (ms: DeckModel[], c?: DeckCharacter) =>
  !c ? ms.filter((m) => !m.capabilities.requiresLora) : ms.filter((m) => m.capabilities.supportsReferences || (m.capabilities.supportsLora && c.hasLora));
const bestImageModel = (ms: DeckModel[], c?: DeckCharacter) => {
  const u = usableImageModels(ms, c);
  return (c?.hasLora && u.find((m) => m.capabilities.supportsLora)?.id) || u.find((m) => m.tier === "budget")?.id || u[0]?.id;
};
const viaAssets = (m: DeckModel | undefined, c: DeckCharacter | undefined) => Boolean(m?.capabilities.rejectsFaces && (c?.seedanceAssets ?? 0) > 0);
const takesCharacter = (m: DeckModel, c: DeckCharacter) => Boolean(m.capabilities.supportsStartImage && (!m.capabilities.rejectsFaces || viaAssets(m, c)));
function durations(m: DeckModel | undefined): number[] {
  const c = m?.capabilities ?? {};
  if (c.durations) return c.durations;
  const min = c.minDuration ?? 1;
  const max = c.maxDuration ?? 10;
  return Array.from({ length: max - min + 1 }, (_, i) => min + i);
}
const charOpts = (cs: DeckCharacter[]): Opt[] => [{ value: "", label: "None" }, ...cs.map((c) => ({ value: c.id, label: c.name, glyph: personGlyph(c.name, c.coverUrl) }))];
const asOption = (m: DeckModel) => ({ id: m.id, name: m.name, description: null, tier: m.tier, pricing: m.pricing, capabilities: m.capabilities });

function videoState(v: Vals, d: ChatData) {
  const chars = d.characters.filter((c) => d.keyframe || c.seedanceAssets > 0);
  const ch = chars.find((c) => c.id === str(v, "char"));
  const models = ch ? d.models.video.filter((m) => takesCharacter(m, ch)) : d.models.video;
  const m = models.find((x) => x.id === str(v, "model"));
  const caps = m?.capabilities ?? {};
  const split = Boolean(caps.supportsAudio && caps.supportsVoiceScript);
  const useStart = Boolean(!ch && asset(v, "start") && caps.supportsStartImage);
  return { chars, ch, models, m, caps, split, useStart, voiceOn: Boolean(caps.supportsAudio && (split ? v.voice : v.sound)), musicOn: split && Boolean(v.music) };
}

const TYPES: TypeDef[] = [
  {
    key: "image",
    name: "Image",
    icon: "image",
    sd: "Make pictures from a text prompt",
    desc: "Pictures from a prompt, with or without a character.",
    tip: "Pick a character to keep the same face. Trained characters unlock their LoRA model.",
    action: () => "Generate",
    fields: (v, d) => {
      const ch = d.characters.find((c) => c.id === str(v, "char"));
      const models = usableImageModels(d.models.image, ch);
      const caps = models.find((m) => m.id === str(v, "model"))?.capabilities ?? {};
      const f: Field[] = [];
      if (d.characters.length) f.push(sel("char", "Character", "character", charOpts(d.characters), { tip: "Keep a saved person in the picture" }));
      f.push(sel("model", "Model", "model", modelOpts(models, (m) => formatUsd(estimateImageMicros(m.pricing, m.capabilities.aspectRatios ? null : "landscape_4_3", 1)) + " each"), { def: bestImageModel(d.models.image, ch) }));
      if (caps.aspectRatios) f.push(sel("ar", "Aspect ratio", "grid", caps.aspectRatios.map((r) => ({ value: r, label: IMAGE_ASPECT_LABELS[r] ?? r, short: r, glyph: ratioGlyph(r) }))));
      else
        f.push(
          sel(
            "size",
            "Size",
            "grid",
            ((caps.imageSizes ?? Object.keys(IMAGE_SIZES)) as ImageSize[]).map((s) => ({
              value: s,
              label: IMAGE_SIZE_LABELS[s],
              short: (/\d+:\d+/.exec(IMAGE_SIZE_LABELS[s])?.[0] ?? "1:1") + (s === "square_hd" ? " HD" : ""),
              glyph: shapeGlyph(IMAGE_SIZES[s][0], IMAGE_SIZES[s][1]),
            })),
            { def: "landscape_4_3" },
          ),
        );
      f.push(sel("n", "Images", "stack", Array.from({ length: caps.maxImages ?? 4 }, (_, i) => ({ value: String(i + 1), label: String(i + 1), short: `×${i + 1}` })), { tip: "How many to make at once" }));
      f.push(text("prompt", "Prompt", "Describe the image…", 2000, { main: true, required: true }));
      return f;
    },
    price: (v, d) => {
      const m = d.models.image.find((x) => x.id === str(v, "model"));
      return m ? formatUsd(estimateImageMicros(m.pricing, m.capabilities.aspectRatios ? null : (str(v, "size") as ImageSize) || null, num(v, "n") || 1)) : null;
    },
    submit: async (v, { data }) => {
      const m = data.models.image.find((x) => x.id === str(v, "model"));
      if (!m) return { ok: false, error: "No image model is set up yet. Add a key in Settings." };
      const r = await postGeneration("/api/generations", {
        kind: "image",
        modelId: m.id,
        prompt: str(v, "prompt"),
        numImages: num(v, "n") || 1,
        characterId: str(v, "char") || null,
        ...(m.capabilities.aspectRatios ? { aspectRatio: str(v, "ar") } : { imageSize: str(v, "size") }),
      });
      return r.ok ? { ok: true, generation: r.generation, note: `Generate: ${str(v, "prompt").slice(0, 60)}` } : r;
    },
  },
  {
    key: "video",
    name: "Video",
    icon: "video",
    sd: "Make a clip from text or a picture",
    desc: "Clips from text, or from a start frame. Animation is drawn by Claude, with voice-over and music.",
    tip: "With a character, Gen first makes a keyframe picture, then animates it.",
    action: () => "Generate",
    fields: (v, d) => {
      const s = videoState(v, d);
      const f: Field[] = [];
      if (s.chars.length) f.push(sel("char", "Character", "character", charOpts(s.chars), { tip: "Animate a saved person. Clears the start and end frames" }));
      f.push(sel("model", "Model", "model", modelOpts(s.models, (m) => (m.capabilities.supportsVoiceScript ? "Claude" : m.pricing.unit === "second" ? `$${m.pricing.usd}/s` : "")), { def: s.models.find((m) => m.tier === "budget")?.id }));
      if (s.caps.resolutions) f.push(sel("res", "Resolution", "sliders", s.caps.resolutions.map((r) => ({ value: r, label: r }))));
      if (s.caps.ratios && !(s.useStart && s.caps.startImageForcesRatio)) f.push(sel("ratio", "Aspect ratio", "grid", s.caps.ratios.map((r) => ({ value: r, label: r, glyph: ratioGlyph(r) }))));
      const ds = durations(s.m);
      f.push(sel("dur", "Duration", "clock", ds.map((n) => ({ value: String(n), label: `${n} s`, short: `${n}s` })), { def: String(ds.reduce((a, b) => (Math.abs(b - 5) < Math.abs(a - 5) ? b : a), ds[0])) }));
      if (s.caps.supportsAudio && !s.split) f.push({ t: "tog", id: "sound", label: "Sound", icon: "volume", def: true, tip: "Let the model add sound to the clip" });
      if (s.split) {
        f.push({ t: "tog", id: "voice", label: "Voice-over", icon: "voice", def: true, tip: "Add a spoken voice-over" });
        f.push({ t: "tog", id: "music", label: "Music", icon: "music", def: true, tip: "Add a music track" });
      }
      if (!s.ch && s.caps.supportsStartImage) f.push({ t: "slot", id: "start", label: "Start frame", media: "image", optional: true, tip: "The clip starts from this picture" });
      if (s.useStart && s.caps.supportsEndImage) f.push({ t: "slot", id: "end", label: "End frame", media: "image", optional: true, tip: "The clip ends on this picture" });
      if (s.split && s.voiceOn) f.push(text("vscript", "Voice-over script", "One spoken line per line. Leave empty and Claude writes it.", 3000, { optional: true, multi: true }));
      f.push(text("prompt", "Prompt", s.useStart ? "Describe the motion and what happens next…" : "Describe the video…", 2000, { main: true, required: true }));
      return f;
    },
    price: (v, d) => {
      const s = videoState(v, d);
      if (!s.m) return null;
      try {
        const ratio = s.useStart && s.caps.startImageForcesRatio ? null : str(v, "ratio") || null;
        const micros =
          estimateVideoMicros(s.m.pricing, s.caps, { resolution: str(v, "res") || null, ratio, duration: num(v, "dur") || 5, audio: s.voiceOn, music: s.musicOn }) +
          (s.ch && !viaAssets(s.m, s.ch) && d.keyframe ? estimateImageMicros(d.keyframe.pricing, null, 1) : 0);
        return formatUsd(micros);
      } catch {
        return null;
      }
    },
    submit: async (v, { data }) => {
      const s = videoState(v, data);
      if (!s.m) return { ok: false, error: "No video model is set up yet. Add a key in Settings." };
      const sound = { ...initialAnimationSound(data.models.tts.map(asOption)), script: str(v, "vscript") };
      const r = await postGeneration("/api/generations", {
        kind: "video",
        modelId: s.m.id,
        prompt: str(v, "prompt"),
        resolution: str(v, "res") || null,
        ratio: s.useStart && s.caps.startImageForcesRatio ? null : str(v, "ratio") || null,
        duration: num(v, "dur") || 5,
        generateAudio: s.voiceOn || s.musicOn,
        startAssetId: s.useStart ? asset(v, "start")!.id : null,
        endAssetId: s.useStart && s.caps.supportsEndImage ? (asset(v, "end")?.id ?? null) : null,
        characterId: s.ch?.id ?? null,
        ...(s.split ? { voiceOver: s.voiceOn, music: s.musicOn, ...animationSoundRequest(sound, s.voiceOn, s.musicOn) } : {}),
      });
      return r.ok ? { ok: true, generation: r.generation, note: `Generate: ${str(v, "prompt").slice(0, 60)}` } : r;
    },
  },
  {
    key: "talk",
    name: "Talking clip",
    icon: "talk",
    sd: "A face speaks your script",
    desc: "A face photo or one of your avatars speaks a script, or your own voice track.",
    tip: "Avatars speak in their own voice. For a script written by Claude, use the Talk page.",
    action: () => "Make clip",
    fields: (v, d) => {
      const f: Field[] = [];
      if (d.avatars.length) f.push(sel("src", "Speaker", "talk", [{ value: "photo", label: "A face photo", short: "Photo" }, { value: "avatar", label: "An avatar", short: "Avatar" }], { tip: "Who speaks: any face photo, or a saved avatar" }));
      const avatar = d.avatars.length > 0 && str(v, "src") === "avatar";
      if (avatar) f.push(sel("avatar", "Avatar", "avatar", d.avatars.map((a) => ({ value: a.id, label: a.name, glyph: personGlyph(a.name, a.portrait.url) }))));
      else {
        f.push({ t: "slot", id: "face", label: "Face", media: "image", tip: "A clear photo of one face" });
        f.push(sel("mode", "Audio", "parameters", [{ value: "script", label: "Type a script", short: "Script" }, { value: "upload", label: "Upload a voice track", short: "Upload" }]));
        if (str(v, "mode") === "upload") f.push({ t: "slot", id: "track", label: "Voice track", media: "audio" });
        else {
          const vm = d.models.tts.find((m) => m.id === str(v, "vmodel"));
          f.push(sel("vmodel", "Voice model", "model", modelOpts(d.models.tts, (m) => `$${m.pricing.usd}/1k chars`)));
          f.push(sel("vvoice", "Voice", "voice", (vm?.capabilities.voices ?? []).map((x) => ({ value: x.id, label: x.label }))));
        }
      }
      f.push(sel("model", "Video model", "model", modelOpts(d.models.talk, (m) => `$${m.pricing.usd}/s`)));
      if (avatar || str(v, "mode") !== "upload") f.push(text("script", "Script", "What should they say?", 3000, { main: true, required: true }));
      return f;
    },
    price: (v, d) => {
      const m = d.models.talk.find((x) => x.id === str(v, "model"));
      if (!m) return null;
      const n = str(v, "script").length;
      // About 15 characters a second of speech.
      const secs = Math.max(3, Math.round(n / 15));
      return n ? `≈ ${secs} s · ${formatUsd(secs * m.pricing.usd * MICROS)}` : `$${m.pricing.usd}/s`;
    },
    submit: async (v, { data }) => {
      const avatar = str(v, "src") === "avatar" ? data.avatars.find((a) => a.id === str(v, "avatar")) : undefined;
      const face = avatar ? avatar.portrait : asset(v, "face");
      if (!face) return { ok: false, error: "Add the face first" };
      const upload = !avatar && str(v, "mode") === "upload";
      if (upload && !asset(v, "track")) return { ok: false, error: "Add the voice track first" };
      const r = await postGeneration("/api/talk", {
        talkModelId: str(v, "model"),
        imageAssetId: face.id,
        avatarId: avatar?.id,
        ...(upload
          ? { audioAssetId: asset(v, "track")!.id }
          : { script: str(v, "script"), voiceModelId: avatar ? avatar.voiceModelId : str(v, "vmodel"), voice: avatar ? avatar.voice : str(v, "vvoice") }),
      });
      return r.ok ? { ok: true, generation: r.generation, note: `Make clip: ${str(v, "script").slice(0, 60) || "voice track"}` } : r;
    },
  },
  {
    key: "voice",
    name: "Voice",
    icon: "voice",
    sd: "Turn text into speech",
    desc: "Speech from a script, in any voice your models offer.",
    tip: "Voice settings such as stability are on the Voice page.",
    action: () => "Make voice",
    fields: (v, d) => {
      const m = d.models.tts.find((x) => x.id === str(v, "model"));
      const eleven = m ? m.provider === "elevenlabs" || m.endpoint.startsWith("fal-ai/elevenlabs/") : false;
      return [
        sel("model", "Model", "model", modelOpts(d.models.tts, (x) => `$${x.pricing.usd}/1k chars`)),
        sel("voice", "Voice", "voice", (m?.capabilities.voices ?? []).map((x) => ({ value: x.id, label: x.label }))),
        { t: "range", id: "speed", label: "Speed", icon: "sliders", min: eleven ? 0.7 : 0.5, max: eleven ? 1.2 : 2, step: 0.05, def: 1, fmt: (n) => `${n.toFixed(2)}×` },
        text("script", "Script", "Type what to say…", m?.capabilities.maxChars ?? 3000, { main: true, required: true }),
      ];
    },
    price: (v, d) => {
      const m = d.models.tts.find((x) => x.id === str(v, "model"));
      if (!m) return null;
      const n = str(v, "script").length;
      return n ? formatUsd((n / 1000) * m.pricing.usd * MICROS) : `$${m.pricing.usd}/1k chars`;
    },
    submit: async (v) => {
      const r = await postGeneration("/api/voices", { text: str(v, "script"), voiceModelId: str(v, "model"), voice: str(v, "voice"), speed: num(v, "speed") || 1 });
      return r.ok ? { ok: true, generation: r.generation, note: `Make voice: ${str(v, "script").slice(0, 60)}` } : r;
    },
  },
  {
    key: "music",
    name: "Music",
    icon: "music",
    sd: "Make songs or instrumentals",
    desc: "Songs with Suno: describe it simply, or write your own lyrics and style.",
    tip: "Each request makes two takes.",
    action: () => "Make song",
    fields: (v) => {
      const custom = str(v, "mode") === "custom";
      const inst = Boolean(v.inst);
      const f: Field[] = [
        sel("mode", "Mode", "parameters", [{ value: "simple", label: "Simple" }, { value: "custom", label: "Custom" }], { tip: "Simple: one description. Custom: lyrics, style and title" }),
        { t: "tog", id: "inst", label: "Instrumental", icon: "music", def: false, tip: "No vocals" },
      ];
      if (custom && !inst) f.push(sel("gender", "Voice", "voice", [{ value: "", label: "Any voice", short: "Any" }, { value: "f", label: "Female voice", short: "Female" }, { value: "m", label: "Male voice", short: "Male" }]));
      if (custom) f.push({ t: "range", id: "len", label: "Length", icon: "clock", min: 10, max: 360, step: 5, def: 120, fmt: (n) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}` });
      if (custom && !inst) f.push(text("style", "Style of music", "pop, lo-fi hip hop, 90 bpm…", 1000, { required: true }));
      if (custom) f.push(text("title", "Title", "Song title", 80, { optional: true }));
      if (custom && inst) f.push(text("style", "Style of music", "Describe the style: pop, lo-fi hip hop, 90 bpm…", 1000, { main: true, required: true }));
      if (custom && !inst) f.push(text("lyrics", "Lyrics", "Write the lyrics…", 5000, { main: true, required: true }));
      if (!custom) f.push(text("desc", "Song description", "Describe the song…", 500, { main: true, required: true }));
      return f;
    },
    price: () => `≈ ${formatUsd(SUNO_EST_MICROS)} · 2 takes`,
    submit: async (v, { data }) => {
      if (!data.sunoReady) return { ok: false, error: "Add a Suno key in Settings first" };
      const inst = Boolean(v.inst);
      const body =
        str(v, "mode") === "custom"
          ? { mode: "custom", style: str(v, "style"), lyrics: inst ? undefined : str(v, "lyrics"), title: str(v, "title") || undefined, instrumental: inst, vocalGender: str(v, "gender") || null, lengthS: num(v, "len") || 120 }
          : { mode: "simple", description: str(v, "desc"), instrumental: inst };
      const r = await postGeneration("/api/music", body);
      return r.ok ? { ok: true, generation: r.generation, note: `Make song: ${(str(v, "title") || str(v, "desc") || str(v, "style")).slice(0, 60)}` } : r;
    },
  },
  {
    key: "character",
    name: "Character",
    icon: "character",
    sd: "Save a person to reuse in any work",
    desc: "A saved person, from 3 to 20 photos. Train it later for the strongest likeness.",
    tip: "Training is on the character's page, with its cost shown before you start.",
    hint: "Characters need 3 to 20 photos. Send opens the form.",
    action: () => "Open character form",
    fields: () => [],
    submit: async () => ({ ok: true, note: "", go: "/characters" }),
  },
  {
    key: "avatar",
    name: "Avatar",
    icon: "avatar",
    sd: "A face, voice and personality that posts",
    desc: "Faces that talk, a voice, and a bio, tone and style that shape their scripts.",
    tip: "Open an avatar to make a new post as a talking clip.",
    hint: "Avatars need a face and a voice. Send opens the form.",
    action: () => "Open avatar form",
    fields: () => [],
    submit: async () => ({ ok: true, note: "", go: "/avatars" }),
  },
  {
    key: "edit",
    name: "Edit image",
    icon: "edit",
    sd: "Change, extend or upscale a picture",
    desc: "Revise, paint over, extend, swap a face, upscale or remove the background.",
    tip: "Edits are saved as new versions; the original stays.",
    hint: "Pick the picture, then Send opens it in the editor.",
    action: () => "Open in editor",
    fields: () => [{ t: "slot", id: "img", label: "Image", media: "image", tip: "The picture to edit" }],
    submit: async (v) => {
      const a = asset(v, "img");
      return a ? { ok: true, note: "", go: `/edit/${a.id}` } : { ok: false, error: "Add the image first" };
    },
  },
  {
    key: "vstudio",
    name: "Video studio",
    icon: "studio",
    sd: "Put clips, pictures, sound and titles on a timeline",
    desc: "A timeline editor: scenes, transitions, voice-over, music, overlays, then render.",
    tip: "Creating a project opens the editor, where you add scenes and sound.",
    action: () => "Create and open",
    fields: () => [text("name", "Video name", "Name the video (optional)", 80, { main: true })],
    submit: async (v) => {
      const res = await fetch("/api/studio", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: str(v, "name") || undefined }) });
      const d = (await res.json().catch(() => ({}))) as { project?: { id: string }; error?: string };
      return d.project ? { ok: true, note: `Video studio: ${str(v, "name") || "new video"}`, go: `/studio/${d.project.id}` } : { ok: false, error: d.error ?? "Something went wrong" };
    },
  },
  {
    key: "apps",
    name: "Apps",
    icon: "apps",
    sd: "Ready-made recipes with a simple form",
    desc: "Recipes that chain steps: pick one, fill its few fields and run.",
    tip: "Any canvas can be saved as an app.",
    hint: "Pick an app. Send opens it with its form.",
    action: () => "Open app",
    fields: (_v, d) => (d.apps.length ? [sel("app", "App", "apps", d.apps.map((a) => ({ value: a.slug, label: a.name })))] : []),
    submit: async (v) => (str(v, "app") ? { ok: true, note: "", go: `/apps/${str(v, "app")}` } : { ok: false, error: "No apps yet" }),
  },
  {
    key: "canvas",
    name: "Canvas",
    icon: "canvas",
    sd: "Chain steps into a reusable flow",
    desc: "A board of connected steps: text, pictures, models, voice, music and more.",
    tip: "Each step shows its price before the run.",
    action: () => "Create board",
    fields: () => [text("name", "Board name", "Name the board (optional)", 80, { main: true })],
    submit: async (v) => {
      const res = await fetch("/api/canvases", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: str(v, "name") || undefined }) });
      const d = (await res.json().catch(() => ({}))) as { canvas?: { id: string }; error?: string };
      return d.canvas ? { ok: true, note: `Canvas: ${str(v, "name") || "new board"}`, go: `/canvas/${d.canvas.id}` } : { ok: false, error: d.error ?? "Something went wrong" };
    },
  },
];

const GROUPS: { name: string; icon?: IconName; sd: string; types: TypeKey[] }[] = [
  { name: "Generate", icon: "wand", sd: "Make new pictures, clips and sound", types: ["image", "video", "talk", "voice", "music"] },
  { name: "Persona", sd: "People you reuse: characters and avatars", types: ["character", "avatar"] },
  { name: "Edit", sd: "Change pictures and cut videos", types: ["edit", "vstudio"] },
  { name: "Apps", sd: "Run recipes, or build your own flows", types: ["apps", "canvas"] },
];

const typeOf = (k: TypeKey) => TYPES.find((t) => t.key === k)!;

/** Fills in defaults and drops values the current settings no longer offer (repeated: fields depend on each other). */
function normalize(def: TypeDef, v0: Vals, d: ChatData): Vals {
  const v = { ...v0 };
  for (let pass = 0; pass < 3; pass++)
    for (const f of def.fields(v, d)) {
      if (f.t === "sel") {
        if (!f.opts.some((o) => o.value === v[f.id])) v[f.id] = f.def && f.opts.some((o) => o.value === f.def) ? f.def : (f.opts[0]?.value ?? "");
      } else if (f.t === "tog" && v[f.id] === undefined) v[f.id] = f.def;
      else if (f.t === "range") v[f.id] = Math.min(f.max, Math.max(f.min, v[f.id] === undefined ? f.def : num(v, f.id)));
    }
  return v;
}

export type ChatSummary = { name: string; icon: IconName; desc: string; tip: string; price: string | null; rows: [string, string][] };

// ---------- The chat box ----------

export function ChatBox({
  data,
  assistant,
  setAssistant,
  onAsk,
  chat,
  onCreated,
  onNote,
  onSummary,
  saveTo,
}: {
  data: ChatData;
  assistant: boolean;
  setAssistant: (on: boolean) => void;
  onAsk: (text: string) => void;
  /** The assistant: its chats, for the chat picker, and whether it is answering. */
  chat: AssistantState;
  onCreated: (g: GenerationView) => void;
  onNote: (text: string, icon: IconName) => void;
  onSummary: (s: ChatSummary) => void;
  /** Where new work lands, for the Send button's tooltip ("Lighthouse › Stills"). */
  saveTo: string | null;
}) {
  const router = useRouter();
  const [cmd, setCmd] = useState<TypeKey>("image");
  const [lastInGroup, setLastInGroup] = useState<TypeKey[]>(GROUPS.map((g) => g.types[0]));
  const [vals, setVals] = useState<Vals>(() => normalize(typeOf("image"), {}, data));
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const [focusField, setFocusField] = useState<string | null>(null);
  const menu = useMenu();
  const fileInput = useRef<HTMLInputElement>(null);
  const fileTarget = useRef<SlotField | null>(null);
  const main = useRef<HTMLTextAreaElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState(false);

  const def = typeOf(cmd);
  const fields = assistant ? [] : def.fields(vals, data);
  const mainField = fields.find((f): f is TextField => f.t === "text" && Boolean(f.main));
  const price = assistant ? null : (def.price?.(vals, data) ?? null);

  function set(id: string, value: Val) {
    setVals((v) => normalize(def, { ...v, [id]: value }, data));
    setError(null);
  }

  function choose(k: TypeKey) {
    menu.close();
    setCmd(k);
    setVals(normalize(typeOf(k), {}, data));
    setOpened(new Set());
    setAssistant(false);
    setError(null);
    const gi = GROUPS.findIndex((g) => g.types.includes(k));
    setLastInGroup((l) => l.map((x, i) => (i === gi ? k : x)));
    requestAnimationFrame(() => main.current?.focus());
  }

  // The side column's details card follows the settings.
  useEffect(() => {
    const rows: [string, string][] = def
      .fields(vals, data)
      .filter((f): f is SelField | TogField | RangeField => f.t === "sel" || f.t === "tog" || f.t === "range")
      .slice(0, 6)
      .map((f) => [f.label, f.t === "sel" ? (f.opts.find((o) => o.value === vals[f.id])?.label ?? "—") : f.t === "tog" ? (vals[f.id] ? "On" : "Off") : f.fmt(num(vals, f.id))]);
    onSummary({ name: def.name, icon: def.icon, desc: def.desc, tip: def.tip, price: def.price?.(vals, data) ?? null, rows });
  }, [vals, def, data, onSummary]);

  // Grow the prompt with its text, up to 120 px.
  useEffect(() => {
    const t = main.current;
    if (!t) return;
    t.style.height = "auto";
    t.style.height = `${Math.min(120, t.scrollHeight)}px`;
  });

  useEffect(() => {
    const l = line.current;
     
    if (l) setFade(l.scrollWidth - l.clientWidth - l.scrollLeft > 2);
  }, [vals, cmd, assistant]);

  async function onFile(file: File) {
    const f = fileTarget.current;
    if (!f) return;
    setUploading(f.id);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch(`/api/uploads${f.media === "audio" ? "?kind=audio" : ""}`, { method: "POST", body });
      const d = (await res.json().catch(() => ({}))) as { asset?: AssetView; error?: string };
      if (!d.asset) throw new Error(d.error ?? "Upload failed");
      set(f.id, d.asset);
      onNote(`Uploaded ${file.name}`, "upload");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed");
    }
    setUploading(null);
  }

  function validate(): string | null {
    for (const f of fields) {
      if (f.t === "text" && f.required && !str(vals, f.id).trim()) return f.main ? `Write the ${f.label.toLowerCase()} first` : `Add the ${f.label.toLowerCase()} first`;
      if (f.t === "slot" && !f.optional && !asset(vals, f.id)) return `Add the ${f.label.toLowerCase()} first`;
    }
    return null;
  }

  async function send() {
    if (rec) await stopRec(false);
    if (assistant) {
      if (!draft.trim()) return setError("Type a message first");
      onAsk(draft);
      setDraft("");
      return;
    }
    const problem = validate();
    if (problem) return setError(problem);
    const m = [...data.models.image, ...data.models.video].find((x) => x.id === str(vals, "model"));
    if (m?.tier === "premium" && !window.confirm(`${m.name} is a premium model. This will cost about ${price}. Continue?`)) return;
    setBusy(true);
    setError(null);
    const r = await def.submit(vals, { data });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    if (r.generation) onCreated(r.generation);
    if (r.note) onNote(`${r.note}${price && r.generation ? ` · ${price}` : ""}`, def.icon);
    if (r.go) return router.push(r.go);
    // Keep the settings; clear what was written and attached.
    setVals((v) => {
      const next = { ...v };
      for (const f of fields) if (f.t === "text" || f.t === "slot") next[f.id] = f.t === "slot" ? null : "";
      return next;
    });
    setOpened(new Set());
  }

  // ---------- Dictation (Parakeet, on this server) ----------
  const [rec, setRec] = useState<{ started: number; mr: MediaRecorder; target: string } | null>(null);
  const [recSecs, setRecSecs] = useState(0);
  const [transcribing, setTranscribing] = useState(false);
  const chunks = useRef<Blob[]>([]);
  const cancelled = useRef(false);

  useEffect(() => {
    if (!rec) return;
    const t = setInterval(() => setRecSecs(Math.floor((now() - rec.started) / 1000)), 250);
    return () => clearInterval(t);
  }, [rec]);

  /** Which field the words go into: the one you were in, else the prompt. */
  function dictationTarget(): string | null {
    if (assistant) return "__chat";
    if (focusField && fields.some((f) => f.t === "text" && f.id === focusField)) return focusField;
    return mainField?.id ?? fields.find((f) => f.t === "text")?.id ?? null;
  }

  async function startRec() {
    const target = dictationTarget();
    if (!target) return setError("Nothing to type into here");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return setError("This browser can't record audio");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      chunks.current = [];
      cancelled.current = false;
      mr.ondataavailable = (e) => {
        if (e.data.size) chunks.current.push(e.data);
      };
      mr.start();
      setRecSecs(0);
      setError(null);
      setRec({ started: now(), mr, target });
    } catch {
      setError("Allow the microphone to dictate");
    }
  }

  function stopRec(cancel: boolean): Promise<void> {
    const r = rec;
    if (!r) return Promise.resolve();
    setRec(null);
    cancelled.current = cancel;
    return new Promise((resolve) => {
      r.mr.onstop = async () => {
        r.mr.stream.getTracks().forEach((t) => t.stop());
        if (cancelled.current) return resolve();
        const blob = new Blob(chunks.current, { type: r.mr.mimeType || "audio/webm" });
        setTranscribing(true);
        try {
          const res = await fetch("/api/stt", { method: "POST", body: blob, headers: { "Content-Type": blob.type } });
          const d = (await res.json().catch(() => ({}))) as { text?: string; seconds?: number; error?: string };
          if (!res.ok || typeof d.text !== "string") throw new Error(d.error ?? "Dictation failed");
          const words = d.text.trim();
          if (words) {
            if (r.target === "__chat") setDraft((t) => (t ? `${t.trimEnd()} ` : "") + words);
            else setVals((v) => ({ ...v, [r.target]: (str(v, r.target) ? `${str(v, r.target).trimEnd()} ` : "") + words }));
          }
          onNote(`Dictated ${Math.max(1, Math.round(d.seconds ?? (now() - r.started) / 1000))} s · free · on this server`, "mic");
        } catch (e) {
          setError(e instanceof Error ? e.message : "Dictation failed");
        }
        setTranscribing(false);
        resolve();
      };
      r.mr.stop();
    });
  }

  // Esc cancels a recording.
  useEffect(() => {
    if (!rec) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setRec(null);
      cancelled.current = true;
      rec.mr.onstop = () => rec.mr.stream.getTracks().forEach((t) => t.stop());
      rec.mr.stop();
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [rec]);

  // ---------- Rendering ----------

  const settings = fields.filter((f): f is SelField | TogField | RangeField => f.t === "sel" || f.t === "tog" || f.t === "range");
  const slots = fields.filter((f): f is SlotField => f.t === "slot");
  const optionalClosed = fields.filter((f): f is TextField => f.t === "text" && !f.main && Boolean(f.optional) && !opened.has(f.id) && !str(vals, f.id));
  const extras = fields.filter((f): f is TextField => f.t === "text" && !f.main && (!f.optional || opened.has(f.id) || Boolean(str(vals, f.id))));
  const groupOf = GROUPS.findIndex((g) => g.types.includes(cmd));
  const sendLabel = assistant ? "Ask the assistant" : `${def.action(vals)}${price ? ` · ${price}` : ""}${saveTo && def.key !== "character" && def.key !== "avatar" ? ` · saves to ${saveTo}` : ""}`;
  const chip = "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-chip px-1.5 py-[3px] text-caption text-ink outline-none transition-colors hover:bg-surface-3 focus-visible:bg-surface-3";
  const slotCls =
    "inline-flex max-w-52 items-center gap-1.5 whitespace-nowrap rounded-control border border-dashed border-line-strong px-2 py-[3px] text-caption text-ink-muted outline-none hover:border-brand-mist hover:text-ink focus-visible:border-brand-mist";
  const toolBtn = "flex size-[30px] items-center justify-center rounded-control text-ink-muted transition-colors hover:bg-white/[0.07] hover:text-ink";
  const toolOn = "bg-surface-3 text-brand-mist shadow-[inset_0_0_0_1px_rgb(168_197_209/0.35)]";

  const openMenu = menu.open;
  const openSel = settings.find((f): f is SelField => f.t === "sel" && openMenu?.key === `sel:${f.id}`);
  const openRange = settings.find((f): f is RangeField => f.t === "range" && openMenu?.key === `rng:${f.id}`);
  const openSlot = slots.find((f) => openMenu?.key === `slot:${f.id}`);
  const openGroup = openMenu?.key.startsWith("grp:") ? GROUPS[Number(openMenu.key.slice(4))] : undefined;

  return (
    <div className="w-full max-w-[520px] min-w-0 rounded-[14px] border border-line-strong bg-surface-2/95 p-1.5 shadow-float backdrop-blur-xl">
      <input
        ref={fileInput}
        type="file"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void onFile(f);
        }}
      />

      {!assistant && (slots.length > 0 || optionalClosed.length > 0) && (
        <div className="flex flex-wrap gap-1.5 px-1 pt-0.5 pb-1.5">
          {slots.map((f) => {
            const a = asset(vals, f.id);
            return a ? (
              <span key={f.id} className="inline-flex max-w-56 items-center gap-1.5 rounded-control border border-line bg-surface-3 p-[3px] pr-1 text-caption">
                {a.type === "image" ? (
                  // eslint-disable-next-line @next/next/no-img-element -- small preview from our /media route
                  <img src={a.url} alt="" className="size-[22px] rounded-[5px] object-cover" />
                ) : (
                  <Icon name="music" className="size-4 text-brand-mist" />
                )}
                <span className="text-ink-faint">{f.label}</span>
                <button type="button" aria-label={`Remove ${f.label.toLowerCase()}`} title="Remove" onClick={() => set(f.id, null)} className="flex size-5 items-center justify-center rounded-chip text-ink-muted hover:bg-surface-4 hover:text-ink">
                  <Icon name="x" className="size-3" />
                </button>
              </span>
            ) : (
              <button key={f.id} type="button" className={slotCls} aria-haspopup="listbox" title={f.tip} onClick={(e) => menu.toggle(`slot:${f.id}`, e.currentTarget)}>
                <Icon name={uploading === f.id ? "refresh" : f.media === "audio" ? "music" : "image"} className={cn("size-3.5", uploading === f.id && "animate-spin")} />
                {f.label}
                {f.optional && <span className="text-ink-faint">optional</span>}
              </button>
            );
          })}
          {optionalClosed.map((f) => (
            <button key={f.id} type="button" className={slotCls} title={`${f.label} (optional)`} onClick={() => setOpened((s) => new Set(s).add(f.id))}>
              <Icon name="plus" className="size-3.5" />
              {f.label}
            </button>
          ))}
        </div>
      )}

      {!assistant &&
        extras.map((f) => (
          <div key={f.id} className="flex items-start gap-2 border-b border-line px-1.5 py-1">
            <label htmlFor={`x_${f.id}`} className="w-[92px] shrink-0 pt-[3px] text-caption text-ink-faint">
              {f.label}
            </label>
            {f.multi ? (
              <textarea
                id={`x_${f.id}`}
                rows={2}
                maxLength={f.max}
                placeholder={f.ph}
                value={str(vals, f.id)}
                onFocus={() => setFocusField(f.id)}
                onChange={(e) => set(f.id, e.target.value)}
                className="min-w-0 flex-1 resize-none bg-transparent py-[3px] text-caption text-ink outline-none placeholder:text-ink-faint"
              />
            ) : (
              <input
                id={`x_${f.id}`}
                maxLength={f.max}
                placeholder={f.ph}
                autoComplete="off"
                value={str(vals, f.id)}
                onFocus={() => setFocusField(f.id)}
                onChange={(e) => set(f.id, e.target.value)}
                className="min-w-0 flex-1 bg-transparent py-[3px] text-caption text-ink outline-none placeholder:text-ink-faint"
              />
            )}
            {f.optional && (
              <button
                type="button"
                aria-label={`Remove ${f.label.toLowerCase()}`}
                title="Remove"
                onClick={() => {
                  setOpened((s) => {
                    const n = new Set(s);
                    n.delete(f.id);
                    return n;
                  });
                  set(f.id, "");
                }}
                className="flex size-5 items-center justify-center rounded-chip text-ink-muted hover:bg-surface-3 hover:text-ink"
              >
                <Icon name="x" className="size-3" />
              </button>
            )}
          </div>
        ))}

      {assistant || mainField ? (
        <textarea
          ref={main}
          rows={1}
          aria-label={assistant ? "Message the assistant" : mainField!.label}
          maxLength={assistant ? 4000 : mainField!.max}
          placeholder={rec ? "Listening…" : assistant ? "Ask Gen anything" : mainField!.ph}
          value={assistant ? draft : str(vals, mainField!.id)}
          onFocus={() => setFocusField(null)}
          onChange={(e) => (assistant ? setDraft(e.target.value) : set(mainField!.id, e.target.value))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          className="block max-h-[120px] w-full resize-none bg-transparent px-1.5 py-[5px] text-caption leading-relaxed text-ink outline-none placeholder:text-ink-faint"
        />
      ) : (
        def.hint && <p className="px-1.5 py-[5px] text-caption text-ink-faint">{def.hint}</p>
      )}

      {!assistant && (
        <div
          ref={line}
          onScroll={(e) => setFade(e.currentTarget.scrollWidth - e.currentTarget.clientWidth - e.currentTarget.scrollLeft > 2)}
          onWheel={(e) => {
            const l = e.currentTarget;
            if (l.scrollWidth > l.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) l.scrollLeft += e.deltaY;
          }}
          className={cn("flex flex-nowrap items-center gap-px overflow-x-auto px-0.5 pt-1 [scrollbar-width:none]", fade && "[mask-image:linear-gradient(to_right,#000_calc(100%-28px),transparent)]")}
        >
          <span className="inline-flex shrink-0 items-center gap-1 py-[3px] pr-1.5 pl-0.5 text-caption font-medium whitespace-nowrap text-brand-mist">
            <Icon name={def.icon} className="size-3.5" />
            {def.name}
          </span>
          {settings.length > 0 && <span aria-hidden="true" className="mx-1 h-3.5 w-px shrink-0 bg-line-strong" />}
          {settings.map((f) => {
            if (f.t === "sel") {
              const o = f.opts.find((x) => x.value === vals[f.id]);
              const label = o?.label ?? "—";
              const short = f.id === "char" && !vals[f.id] ? "" : (o?.short ?? label);
              return (
                <button
                  key={f.id}
                  type="button"
                  aria-haspopup="listbox"
                  aria-label={`${f.label}: ${label}`}
                  title={`${f.label}: ${label}${f.tip ? ` — ${f.tip}` : ""}`}
                  onClick={(e) => menu.toggle(`sel:${f.id}`, e.currentTarget)}
                  className={cn(chip, openMenu?.key === `sel:${f.id}` && "bg-surface-3")}
                >
                  {o?.glyph ?? <Icon name={f.id === "char" ? "user" : f.icon} className="size-3.5 text-ink-faint" />}
                  {short && <span>{short}</span>}
                </button>
              );
            }
            if (f.t === "tog") {
              const on = Boolean(vals[f.id]);
              return (
                <button key={f.id} type="button" role="switch" aria-checked={on} aria-label={f.label} title={`${f.label}: ${on ? "on" : "off"}${f.tip ? ` — ${f.tip}` : ""}`} onClick={() => set(f.id, !on)} className={cn(chip, "relative")}>
                  <Icon name={f.icon} className={cn("size-[15px]", on ? "text-brand-mist" : "text-ink-faint")} />
                  {!on && <span aria-hidden="true" className="absolute top-1/2 left-1/2 h-px w-4 -translate-x-1/2 -translate-y-1/2 -rotate-45 bg-ink-faint" />}
                </button>
              );
            }
            return (
              <button key={f.id} type="button" aria-haspopup="dialog" aria-label={`${f.label}: ${f.fmt(num(vals, f.id))}`} title={`${f.label}: ${f.fmt(num(vals, f.id))}`} onClick={(e) => menu.toggle(`rng:${f.id}`, e.currentTarget)} className={chip}>
                <Icon name={f.icon} className="size-3.5 text-ink-faint" />
                <span>{f.fmt(num(vals, f.id))}</span>
              </button>
            );
          })}
          <span aria-hidden="true" className="w-4 shrink-0" />
        </div>
      )}

      <div className="mt-1 flex items-center gap-0.5">
        {/* Assistant on: which chat you are in, and the others. */}
        {assistant && (
          <button
            type="button"
            aria-haspopup="listbox"
            aria-label={`Chat: ${chat.session?.title ?? "New chat"}`}
            title={chat.session?.title ?? "New chat"}
            onClick={(e) => menu.toggle("chats", e.currentTarget)}
            className="inline-flex h-[30px] max-w-[46%] min-w-0 items-center gap-1.5 rounded-control px-2 text-caption text-ink-muted transition-colors hover:bg-white/[0.07] hover:text-ink"
          >
            <Icon name="list" className="size-3.5 shrink-0" />
            <span className="truncate">{chat.session?.title ?? "New chat"}</span>
            <Icon name="chevronDown" className="size-3 shrink-0" />
          </button>
        )}
        {/* Wide screens: one button per group. Phones: one menu holding every type. */}
        {!assistant && (
          <>
            <div className="hidden items-center gap-0.5 sm:flex">
              {GROUPS.map((g, gi) => {
                const active = gi === groupOf;
                const k = active ? cmd : lastInGroup[gi];
                return (
                  <button key={g.name} type="button" aria-haspopup="listbox" aria-label={g.name} data-tip={g.name} onClick={(e) => menu.toggle(`grp:${gi}`, e.currentTarget)} className={cn(toolBtn, active && toolOn)}>
                    <Icon name={g.icon ?? typeOf(k).icon} className="size-4" />
                  </button>
                );
              })}
            </div>
            <button type="button" aria-haspopup="listbox" aria-label="Choose what to make" onClick={(e) => menu.toggle("all", e.currentTarget)} className="flex h-[30px] items-center gap-1 rounded-control bg-surface-3 px-2 text-brand-mist sm:hidden">
              <Icon name={def.icon} className="size-4" />
              <Icon name="chevronDown" className="size-3 rotate-180" />
            </button>
          </>
        )}
        <span className="flex-1" />
        {error && (
          <span role="alert" className="mr-1.5 truncate text-right text-micro text-danger">
            {error}
          </span>
        )}
        {rec ? (
          <span className="mr-1 flex items-center gap-1.5 text-micro text-danger">
            <span className="size-[7px] animate-pulse rounded-full bg-danger" />
            {Math.floor(recSecs / 60)}:{String(recSecs % 60).padStart(2, "0")}
          </span>
        ) : (
          !error && price && <span className="mr-1 text-micro whitespace-nowrap text-ink-faint">{price}</span>
        )}
        <button
          type="button"
          role="switch"
          aria-checked={assistant}
          aria-label="Assistant"
          data-tip={assistant ? "Assistant on: chat only" : "Assistant off: settings"}
          onClick={() => {
            menu.close();
            setError(null);
            setAssistant(!assistant);
            requestAnimationFrame(() => main.current?.focus());
          }}
          className={cn(toolBtn, assistant && toolOn)}
        >
          <Icon name="sparkles" className="size-4" />
        </button>
        <button
          type="button"
          aria-pressed={Boolean(rec)}
          aria-label={rec ? "Stop dictating" : "Dictate"}
          data-tip={rec ? "Stop (Esc cancels)" : transcribing ? "Writing it down…" : "Dictate"}
          disabled={transcribing}
          onClick={() => void (rec ? stopRec(false) : startRec())}
          className={cn(toolBtn, "disabled:opacity-50", rec && "bg-danger-soft text-danger")}
        >
          <Icon name={rec ? "stop" : transcribing ? "refresh" : "mic"} className={cn("size-4", transcribing && "animate-spin")} />
        </button>
        <button
          type="button"
          aria-label={assistant ? "Send" : def.action(vals)}
          data-tip={sendLabel}
          data-tip-pos="end"
          disabled={busy || (assistant && chat.busy)}
          onClick={() => void send()}
          className="flex size-[30px] items-center justify-center rounded-full bg-brand-mist text-canvas transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          <Icon name={busy ? "refresh" : "right"} className={cn("size-4", busy ? "animate-spin" : "-rotate-90")} />
        </button>
      </div>

      {openGroup && (
        <Menu
          anchor={openMenu!.el}
          title={openGroup.name}
          onClose={menu.close}
          items={openGroup.types.map((k) => ({ key: k, label: typeOf(k).name, note: typeOf(k).sd, icon: <Icon name={typeOf(k).icon} className="size-4 text-brand-mist" />, active: k === cmd, onSelect: () => choose(k) }))}
        />
      )}
      {openMenu?.key === "chats" && (
        <Menu
          anchor={openMenu.el}
          title="Chats"
          onClose={menu.close}
          items={[
            { key: "new", label: "New chat", icon: <Icon name="plus" className="size-3.5 text-brand-mist" />, active: !chat.session, onSelect: () => chat.setSession(null) },
            ...(chat.sessions.length ? [{ heading: "Recent" }] : []),
            ...chat.sessions.map((s) => ({
              key: s.id,
              label: s.title.length > 42 ? `${s.title.slice(0, 41)}…` : s.title,
              note: ago(s.updatedAt),
              active: chat.session?.id === s.id,
              onSelect: () => void chat.openSession(s.id),
            })),
          ]}
        />
      )}
      {openMenu?.key === "all" && (
        <Menu
          anchor={openMenu.el}
          onClose={menu.close}
          items={GROUPS.flatMap((g): MenuItem[] => [{ heading: g.name }, ...g.types.map((k) => ({ key: k, label: typeOf(k).name, icon: <Icon name={typeOf(k).icon} className="size-4 text-brand-mist" />, active: k === cmd, onSelect: () => choose(k) }))])}
        />
      )}
      {openSel && (
        <Menu anchor={openMenu!.el} title={openSel.label} onClose={menu.close} items={openSel.opts.map((o) => ({ key: o.value || "_", label: o.label, note: o.note, icon: o.glyph, active: o.value === vals[openSel.id], onSelect: () => set(openSel.id, o.value) }))} />
      )}
      {openRange && (
        <Menu anchor={openMenu!.el} title={`${openRange.label} · ${openRange.fmt(openRange.min)} to ${openRange.fmt(openRange.max)}`} onClose={menu.close}>
          <div className="flex items-center gap-2 px-2 pt-1 pb-2">
            <input type="range" aria-label={openRange.label} min={openRange.min} max={openRange.max} step={openRange.step} value={num(vals, openRange.id)} onChange={(e) => set(openRange.id, Number(e.target.value))} className="w-40 accent-brand-mist" />
            <span className="min-w-11 text-right font-mono tabular-nums">{openRange.fmt(num(vals, openRange.id))}</span>
          </div>
        </Menu>
      )}
      {openSlot && (
        <Menu
          anchor={openMenu!.el}
          title={openSlot.label}
          onClose={menu.close}
          items={[
            {
              key: "up",
              label: "Upload a file",
              note: openSlot.media === "audio" ? "MP3 or WAV" : "PNG, JPEG or WebP",
              icon: <Icon name="upload" className="size-4 text-brand-mist" />,
              onSelect: () => {
                fileTarget.current = openSlot;
                if (fileInput.current) fileInput.current.accept = openSlot.media === "audio" ? "audio/mpeg,audio/wav,.mp3,.wav" : "image/png,image/jpeg,image/webp";
                fileInput.current?.click();
              },
            },
          ]}
        >
          {openSlot.media === "image" && data.recentImages.length > 0 && (
            <>
              <p className="mt-1 border-t border-line px-2 pt-2 pb-1 text-micro text-ink-faint">Pick from library</p>
              <div className="grid grid-cols-4 gap-1 p-1">
                {data.recentImages.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    role="option"
                    aria-selected={false}
                    aria-label="Use this picture"
                    onClick={() => {
                      set(openSlot.id, a);
                      menu.close();
                    }}
                    className="size-[42px] overflow-hidden rounded-chip outline-none hover:ring-2 hover:ring-brand-mist focus-visible:ring-2 focus-visible:ring-brand-mist"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- thumbnail from our /media route */}
                    <img src={a.url.startsWith("/media/") ? `${a.url}?w=120` : a.url} alt="" className="size-full object-cover" />
                  </button>
                ))}
              </div>
            </>
          )}
        </Menu>
      )}
    </div>
  );
}
