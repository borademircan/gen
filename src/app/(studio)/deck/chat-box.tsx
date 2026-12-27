"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon, cn, type IconName } from "@/components/ui";
import type { AssetView, GenerationView } from "@/lib/generations";
import { estimateImageMicros, estimateVideoMicros, formatUsd, IMAGE_ASPECT_LABELS, IMAGE_SIZE_LABELS, IMAGE_SIZES, MICROS, SUNO_EST_MICROS, type ImageSize } from "@/lib/pricing";
import { animationSoundRequest, initialAnimationSound } from "../video/animation-sound";
import { postGeneration } from "../use-generation-streams";
import { Menu, useMenu } from "./menu";
import type { ChatData, DeckCharacter, DeckModel } from "./types";
import { useDictation } from "./use-dictation";

// ---------- Values and fields ----------

type Val = string | number | boolean | AssetView | null | undefined;
type Vals = Record<string, Val>;
const str = (v: Vals, k: string) => (typeof v[k] === "string" ? (v[k] as string) : "");
const num = (v: Vals, k: string) => (typeof v[k] === "number" ? (v[k] as number) : Number(v[k]) || 0);
const asset = (v: Vals, k: string) => (v[k] && typeof v[k] === "object" ? (v[k] as AssetView) : null);

type Opt = { value: string; label: string; short?: string; glyph?: ReactNode; note?: string };
type SelField = { t: "sel"; id: string; label: string; icon: IconName; opts: Opt[]; def?: string; tip?: string };
type TogField = { t: "tog"; id: string; label: string; icon: IconName; def: boolean; tip?: string };
type RangeField = { t: "range"; id: string; label: string; icon: IconName; min: number; max: number; step: number; def: number; fmt: (n: number) => string };
/** A whole number picked with − and + (or typed), shown as "3 pages". */
type NumField = { t: "num"; id: string; label: string; icon: IconName; min: number; max: number; def: number; unit: (n: number) => string; tip?: string };
type SlotField = { t: "slot"; id: string; label: string; media: "image" | "audio"; optional?: boolean; tip?: string };
type TextField = { t: "text"; id: string; label: string; ph: string; max: number; main?: boolean; optional?: boolean; multi?: boolean; required?: boolean };
type Field = SelField | TogField | RangeField | NumField | SlotField | TextField;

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

const modelOpts = (ms: DeckModel[], note: (m: DeckModel) => string): Opt[] =>
  ms.map((m) => ({ value: m.id, label: m.name, short: shortModel(m.name), note: note(m) + (m.tier === "premium" ? " · premium" : "") }));

// ---------- What each type needs ----------

type Ctx = { data: ChatData };
/** `open`: a page to go to once it has started (3D opens its page there). */
type Result = { ok: true; generation?: GenerationView; note: string; open?: string } | { ok: false; error: string };

type TypeKey = "image" | "video" | "talk" | "voice" | "music" | "three" | "page" | "design" | "edit";
type TypeDef = {
  key: TypeKey;
  name: string;
  icon: IconName;
  sd: string;
  fields: (v: Vals, d: ChatData) => Field[];
  price?: (v: Vals, d: ChatData) => string | null;
  action: (v: Vals) => string;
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
      if (!s.ch && s.caps.supportsEndImage) f.push({ t: "slot", id: "end", label: "End frame", media: "image", optional: true, tip: "The clip ends on this picture. Needs a start frame too" });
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
      if (!s.ch && s.caps.supportsEndImage && asset(v, "end") && !s.useStart) return { ok: false, error: "An end frame needs a start frame too. Add one, or remove the end frame." };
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
    key: "three",
    name: "3D",
    icon: "model",
    sd: "Make an interactive three.js page, a 360° panorama, a Blender model or a 3D video",
    action: (v) => ({ video: "Make 3D video", panorama: "Make panorama", blender: "Make model" })[str(v, "make")] ?? "Make 3D page",
    // Fast or Best is Gen's saved setting (switched from the sidebar), so it isn't asked here.
    fields: (v) => {
      const make = str(v, "make");
      const f: Field[] = [
        sel(
          "make",
          "Make",
          "model",
          [
            { value: "page", label: "Interactive page", short: "Page" },
            { value: "panorama", label: "Panorama (360°)", short: "Panorama" },
            { value: "blender", label: "Blender model", short: "Blender" },
            { value: "video", label: "Video", short: "Video" },
          ],
          { tip: "A three.js page you can move around in, a 360° world to look around from inside, a realistic Blender render with a model to orbit, or a video in the library" },
        ),
      ];
      if (make === "video") {
        f.push(sel("dur", "Length", "clock", THREE_DURATIONS.map((d) => ({ value: String(d), label: `${d} s` })), { def: "10" }));
        f.push(sel("ratio", "Aspect ratio", "grid", THREE_RATIOS.map((r) => ({ value: r, label: r, glyph: ratioGlyph(r) }))));
        f.push(sel("res", "Size", "parameters", ["720p", "1080p"].map((r) => ({ value: r, label: r }))));
      } else {
        if (make !== "blender")
          f.push(
            sel("variants", "Versions", "layers", [1, 2, 3].map((n) => ({ value: String(n), label: n === 1 ? "1 version" : `Best of ${n}`, short: n === 1 ? "1 version" : `Best of ${n}` })), {
              def: "1",
              tip: "Several Claude writers make it side by side; Gen runs them all and a judge keeps the best",
            }),
          );
        f.push(
          sel("rounds", "Fix rounds", "refresh", [0, 1, 2, 3, 5].map((n) => ({ value: String(n), label: n === 0 ? "No fix rounds" : `${n} fix round${n === 1 ? "" : "s"}`, short: n === 0 ? "No fixes" : `${n} fix${n === 1 ? "" : "es"}` })), {
            def: "0",
            tip: "Afterwards, Gen runs it and Claude fixes errors and anything that looks off, this many times",
          }),
        );
        if (make === "blender") f.push({ t: "slot", id: "photo", label: "Photo", media: "image", optional: true, tip: "A photo of the object to model (optional): Blender builds it to match" });
      }
      f.push(
        text(
          "prompt",
          "Description",
          make === "panorama" ? "Describe the place to stand in: a misty pine forest at dawn…" : make === "blender" ? "Describe the object: a vintage brass desk lamp…" : "Describe the 3D scene…",
          2000,
          { main: true, required: make !== "blender" },
        ),
      );
      return f;
    },
    price: () => "Free",
    submit: async (v) => {
      const prompt = str(v, "prompt");
      const make = str(v, "make");
      const photo = asset(v, "photo");
      if (make === "blender" && !prompt && !photo) return { ok: false, error: "Describe the object or add a photo of it" };
      const rounds = Number(str(v, "rounds")) || 0;
      const body =
        make === "video"
          ? { prompt, duration: Number(str(v, "dur")) || 10, ratio: str(v, "ratio") || "16:9", resolution: str(v, "res") || "720p" }
          : make === "blender"
            ? { engine: "blender", prompt, rounds, ...(photo ? { photoId: photo.id } : {}) }
            : { prompt, rounds, variants: Number(str(v, "variants")) || 1, kind: make === "panorama" ? "panorama" : "scene" };
      const res = await fetch(make === "video" ? "/api/three/video" : "/api/three", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
      const d = (await res?.json().catch(() => ({}))) as { page?: { id: string }; generation?: { id: string }; error?: string } | undefined;
      const what = ({ video: "3D video", panorama: "Panorama", blender: "Blender model" } as Record<string, string>)[make] ?? "3D page";
      if (d?.page) return { ok: true, note: `${what}: ${(prompt || "from a photo").slice(0, 60)}`, open: `/3d/${d.page.id}` };
      if (d?.generation) return { ok: true, note: `${what}: ${prompt.slice(0, 60)}`, open: `/library/${d.generation.id}` };
      return { ok: false, error: d?.error ?? "Couldn't start it. Try again." };
    },
  },
];

TYPES.push({
  key: "page",
  name: "Page",
  icon: "browser",
  sd: "Have Claude, or a team of agents you watch at work, build a webpage",
  action: (v) => (str(v, "by") === "one" ? "Make page" : "Build with agents"),
  // Fast or Best is Gen's saved setting (switched from the sidebar), so it isn't asked here.
  fields: () => [
    sel(
      "by",
      "Built by",
      "sparkles",
      [
        ...[3, 4, 5, 6, 8, 10].map((n) => ({ value: String(n), label: `A team of ${n} agents, live`, short: `${n} agents` })),
        { value: "one", label: "One Claude (the whole page at once)", short: "One Claude" },
      ],
      { def: "6", tip: "A team: a planner agent designs the page and splits it into sections, then an agent builds each one, several at once, while you watch. One Claude: the whole page in one go" },
    ),
    sel("rounds", "Fix rounds", "refresh", [0, 1, 2, 3].map((n) => ({ value: String(n), label: n === 0 ? "No fix rounds" : `${n} fix round${n === 1 ? "" : "s"}`, short: n === 0 ? "No fixes" : `${n} fix${n === 1 ? "" : "es"}` })), {
      def: "0",
      tip: "After the page is written, Gen runs it and a reviewer fixes errors and anything that looks off, this many times",
    }),
    text("prompt", "Description", "Describe the page: a landing page for my bike repair stand, with services, prices, opening hours and contact…", 20_000, { main: true, required: true }),
  ],
  price: () => "Free",
  submit: async (v) => {
    const prompt = str(v, "prompt");
    const by = str(v, "by");
    const res = await fetch("/api/pages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt, rounds: Number(str(v, "rounds")) || 0, ...(by !== "one" ? { agents: Number(by) || 6 } : {}) }),
    }).catch(() => null);
    const d = (await res?.json().catch(() => ({}))) as { page?: { id: string }; error?: string } | undefined;
    if (d?.page) return { ok: true, note: `${by === "one" ? "Page" : "Agents building"}: ${prompt.slice(0, 60)}`, open: `/pages/${d.page.id}` };
    return { ok: false, error: d?.error ?? "Couldn't start it. Try again." };
  },
});

const DESIGN_SHAPES = { portrait: ["Portrait post 4:5", 1080, 1350], square: ["Square post 1:1", 1080, 1080], story: ["Story / Reel 9:16", 1080, 1920], landscape: ["Landscape 16:9", 1920, 1080] } as const;

TYPES.push({
  key: "design",
  name: "Design",
  icon: "palette",
  sd: "A team of agents draws a post, carousel or poster as layers you can edit, while you watch",
  action: () => "Design with agents",
  fields: () => [
    sel("agents", "Team", "sparkles", [2, 3, 4, 5, 6].map((n) => ({ value: String(n), label: `A team of ${n} agents, live`, short: `${n} agents` })), {
      def: "4",
      tip: "A planner agent outlines the design and splits each page into zones; then every agent draws one zone at once, layer by layer, while you watch",
    }),
    sel("size", "Size", "grid", Object.entries(DESIGN_SHAPES).map(([value, [label, w, h]]) => ({ value, label, short: label.split(" ").pop(), glyph: shapeGlyph(w, h) })), { def: "portrait" }),
    { t: "num", id: "pages", label: "Pages", icon: "layers", min: 1, max: 10, def: 1, unit: (n) => (n === 1 ? "page" : "pages"), tip: "More than one page makes a carousel (up to 10)" },
    text("prompt", "Description", "Describe the design: an Instagram carousel with 5 tips for better sleep, calm navy and cream, big headlines…", 20_000, { main: true, required: true }),
  ],
  price: () => "Free",
  submit: async (v) => {
    const prompt = str(v, "prompt");
    const res = await fetch("/api/designs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt, agents: Number(str(v, "agents")) || 4, size: str(v, "size") || "portrait", pages: num(v, "pages") || 1 }),
    }).catch(() => null);
    const d = (await res?.json().catch(() => ({}))) as { design?: { id: string }; error?: string } | undefined;
    if (d?.design) return { ok: true, note: `Agents designing: ${prompt.slice(0, 60)}`, open: `/designs/${d.design.id}` };
    return { ok: false, error: d?.error ?? "Couldn't start it. Try again." };
  },
});

TYPES.push({
  key: "edit",
  name: "Edit",
  icon: "studio",
  sd: "A team of agents edits a video from stock footage, with titles and sound effects, while you watch",
  action: () => "Edit with agents",
  fields: () => [
    sel("agents", "Team", "sparkles", [3, 4, 5, 6].map((n) => ({ value: String(n), label: `A team of ${n} agents, live`, short: `${n} agents` })), {
      def: "4",
      tip: "A director agent plans the scenes; shot agents find the footage, a titles agent writes the words on screen and a sound agent adds sound effects, all at once, while you watch",
    }),
    sel("ratio", "Shape", "grid", ["9:16", "16:9", "1:1", "4:5"].map((r) => ({ value: r, label: r, glyph: ratioGlyph(r) })), { def: "9:16" }),
    sel("seconds", "Length", "clock", [15, 30, 45, 60].map((n) => ({ value: String(n), label: `${n} seconds`, short: `${n}s` })), { def: "30" }),
    text("prompt", "Description", "Describe the video: a 30-second reel for my coffee roastery, from green beans to the perfect pour, ending with our address…", 20_000, { main: true, required: true }),
  ],
  price: () => "Free",
  submit: async (v) => {
    const prompt = str(v, "prompt");
    const res = await fetch("/api/studio", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt, agents: Number(str(v, "agents")) || 4, ratio: str(v, "ratio") || "9:16", seconds: Number(str(v, "seconds")) || 30 }),
    }).catch(() => null);
    const d = (await res?.json().catch(() => ({}))) as { project?: { id: string }; error?: string } | undefined;
    if (d?.project) return { ok: true, note: `Agents editing: ${prompt.slice(0, 60)}`, open: `/studio/${d.project.id}` };
    return { ok: false, error: d?.error ?? "Couldn't start it. Try again." };
  },
});

const THREE_DURATIONS = [5, 10, 15, 20, 30];
const THREE_RATIOS = ["16:9", "9:16", "1:1"];

/** What the box can make, in the order its drop-up lists them. */
const KINDS: TypeKey[] = ["image", "video", "talk", "voice", "music", "three", "page", "design", "edit"];

/** Dictated words go after what's already written. */
const withWords = (written: string, words: string) => (written ? `${written.trimEnd()} ` : "") + words;

const typeOf = (k: TypeKey) => TYPES.find((t) => t.key === k)!;
/** What the box starts on: Page on the Pages screens, 3D on the 3D screens, else Image. */
const startType = (path: string | null): TypeKey => (path?.startsWith("/pages") ? "page" : path?.startsWith("/3d") ? "three" : path?.startsWith("/designs") ? "design" : path?.startsWith("/studio") ? "edit" : "image");

/** Fills in defaults and drops values the current settings no longer offer (repeated: fields depend on each other). */
function normalize(def: TypeDef, v0: Vals, d: ChatData): Vals {
  const v = { ...v0 };
  for (let pass = 0; pass < 3; pass++)
    for (const f of def.fields(v, d)) {
      if (f.t === "sel") {
        if (!f.opts.some((o) => o.value === v[f.id])) v[f.id] = f.def && f.opts.some((o) => o.value === f.def) ? f.def : (f.opts[0]?.value ?? "");
      } else if (f.t === "tog" && v[f.id] === undefined) v[f.id] = f.def;
      else if (f.t === "range") v[f.id] = Math.min(f.max, Math.max(f.min, v[f.id] === undefined ? f.def : num(v, f.id)));
      else if (f.t === "num") v[f.id] = Math.round(Math.min(f.max, Math.max(f.min, v[f.id] === undefined || !Number.isFinite(num(v, f.id)) ? f.def : num(v, f.id))));
    }
  return v;
}

// ---------- The chat box ----------

export function ChatBox({
  data,
  onCreated,
  onNote,
  saveTo,
}: {
  data: ChatData;
  onCreated: (g: GenerationView) => void;
  onNote: (text: string, icon: IconName) => void;
  /** Where new work lands, for the Send button's tooltip ("Lighthouse › Stills"). */
  saveTo: string | null;
}) {
  const router = useRouter();
  // On the Pages and 3D screens the box starts on Page or 3D; everywhere else on Image.
  const path = usePathname();
  const [cmd, setCmd] = useState<TypeKey>(() => startType(path));
  const [vals, setVals] = useState<Vals>(() => normalize(typeOf(startType(path)), {}, data));
  const [opened, setOpened] = useState<Set<string>>(new Set());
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
  const fields = def.fields(vals, data);
  const mainField = fields.find((f): f is TextField => f.t === "text" && Boolean(f.main));
  const price = def.price?.(vals, data) ?? null;

  function set(id: string, value: Val) {
    setVals((v) => normalize(def, { ...v, [id]: value }, data));
    setError(null);
  }

  function choose(k: TypeKey) {
    menu.close();
    setCmd(k);
    setVals(normalize(typeOf(k), {}, data));
    setOpened(new Set());
    setError(null);
    requestAnimationFrame(() => main.current?.focus());
  }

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
  }, [vals, cmd]);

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

  function validate(v: Vals): string | null {
    for (const f of fields) {
      if (f.t === "text" && f.required && !str(v, f.id).trim()) return f.main ? `Write the ${f.label.toLowerCase()} first` : `Add the ${f.label.toLowerCase()} first`;
      if (f.t === "slot" && !f.optional && !asset(v, f.id)) return `Add the ${f.label.toLowerCase()} first`;
    }
    return null;
  }

  async function send() {
    if (busy || dictation.transcribing) return;
    // Still dictating: wait for the words and send them too (this render's values don't have them yet).
    const target = dictation.target;
    const spoken = await dictation.stop();
    if (spoken === null) return; // the dictation failed: its error shows, and nothing is sent without the words
    const v = target && spoken ? { ...vals, [target]: withWords(str(vals, target), spoken) } : vals;
    const price = def.price?.(v, data) ?? null;
    const problem = validate(v);
    if (problem) return setError(problem);
    const m = [...data.models.image, ...data.models.video].find((x) => x.id === str(v, "model"));
    if (m?.tier === "premium" && !window.confirm(`${m.name} is a premium model. This will cost about ${price}. Continue?`)) return;
    setBusy(true);
    setError(null);
    const r = await def.submit(v, { data });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    if (r.generation) onCreated(r.generation);
    if (r.note) onNote(`${r.note}${price && r.generation ? ` · ${price}` : ""}`, def.icon);
    if (r.open) router.push(r.open);
    // Keep the settings; clear what was written and attached.
    setVals((v) => {
      const next = { ...v };
      for (const f of fields) if (f.t === "text" || f.t === "slot") next[f.id] = f.t === "slot" ? null : "";
      return next;
    });
    setOpened(new Set());
  }

  // ---------- Dictation ----------
  const dictation = useDictation({
    onWords: (words, id) => setVals((v) => ({ ...v, [id]: withWords(str(v, id), words) })),
    onError: setError,
    onNote,
  });

  /** Which field the words go into: the one you were in, else the prompt. */
  function dictationTarget(): string | null {
    if (focusField && fields.some((f) => f.t === "text" && f.id === focusField)) return focusField;
    return mainField?.id ?? fields.find((f) => f.t === "text")?.id ?? null;
  }

  function dictate() {
    if (dictation.recording) return void dictation.stop();
    const target = dictationTarget();
    if (!target) return setError("Nothing to type into here");
    void dictation.start(target);
  }

  // ---------- Rendering ----------

  const settings = fields.filter((f): f is SelField | TogField | RangeField | NumField => f.t === "sel" || f.t === "tog" || f.t === "range" || f.t === "num");
  const slots = fields.filter((f): f is SlotField => f.t === "slot");
  const optionalClosed = fields.filter((f): f is TextField => f.t === "text" && !f.main && Boolean(f.optional) && !opened.has(f.id) && !str(vals, f.id));
  const extras = fields.filter((f): f is TextField => f.t === "text" && !f.main && (!f.optional || opened.has(f.id) || Boolean(str(vals, f.id))));
  const sendLabel = `${def.action(vals)}${price ? ` · ${price}` : ""}${saveTo ? ` · saves to ${saveTo}` : ""}`;
  const chip = "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-chip px-1.5 py-[3px] text-caption text-ink outline-none transition-colors hover:bg-surface-3 focus-visible:bg-surface-3";
  const slotCls =
    "inline-flex max-w-52 items-center gap-1.5 whitespace-nowrap rounded-control border border-dashed border-line-strong px-2 py-[3px] text-caption text-ink-muted outline-none hover:border-brand-mist hover:text-ink focus-visible:border-brand-mist";
  const toolBtn = "flex size-[30px] items-center justify-center rounded-control text-ink-muted transition-colors hover:bg-white/[0.07] hover:text-ink";

  const openMenu = menu.open;
  const openSel = settings.find((f): f is SelField => f.t === "sel" && openMenu?.key === `sel:${f.id}`);
  const openRange = settings.find((f): f is RangeField => f.t === "range" && openMenu?.key === `rng:${f.id}`);
  const openSlot = slots.find((f) => openMenu?.key === `slot:${f.id}`);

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

      {(slots.length > 0 || optionalClosed.length > 0) && (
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

      {extras.map((f) => (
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

      {mainField && (
        <textarea
          ref={main}
          rows={1}
          aria-label={mainField.label}
          maxLength={mainField.max}
          placeholder={dictation.recording ? "Listening…" : mainField.ph}
          value={str(vals, mainField.id)}
          onFocus={() => setFocusField(null)}
          onChange={(e) => set(mainField.id, e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          className="block max-h-[120px] w-full resize-none bg-transparent px-1.5 py-[5px] text-caption leading-relaxed text-ink outline-none placeholder:text-ink-faint"
        />
      )}

      <div
        ref={line}
        onScroll={(e) => setFade(e.currentTarget.scrollWidth - e.currentTarget.clientWidth - e.currentTarget.scrollLeft > 2)}
        onWheel={(e) => {
          const l = e.currentTarget;
          if (l.scrollWidth > l.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) l.scrollLeft += e.deltaY;
        }}
        className={cn("flex flex-nowrap items-center gap-px overflow-x-auto px-0.5 pt-1 [scrollbar-width:none]", fade && "[mask-image:linear-gradient(to_right,#000_calc(100%-28px),transparent)]")}
      >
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
          if (f.t === "num") {
            const n = num(vals, f.id);
            const step = (by: number) => set(f.id, Math.min(f.max, Math.max(f.min, n + by)));
            const btn = "flex size-5 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-surface-3 hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent";
            return (
              <span key={f.id} role="group" aria-label={f.label} title={`${f.label}${f.tip ? ` — ${f.tip}` : ""}`} className="inline-flex shrink-0 items-center gap-0.5 rounded-chip px-1 py-[1px] text-caption text-ink">
                <Icon name={f.icon} className="mr-0.5 size-3.5 text-ink-faint" />
                <button type="button" aria-label={`Fewer ${f.label.toLowerCase()}`} disabled={n <= f.min} onClick={() => step(-1)} className={btn}>
                  <Icon name="minus" className="size-3" />
                </button>
                <input
                  type="number"
                  inputMode="numeric"
                  aria-label={f.label}
                  min={f.min}
                  max={f.max}
                  value={n}
                  onChange={(e) => e.target.value !== "" && set(f.id, Math.round(Math.min(f.max, Math.max(f.min, Number(e.target.value) || f.min))))}
                  className="w-7 [appearance:textfield] bg-transparent text-center font-mono tabular-nums outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
                <button type="button" aria-label={`More ${f.label.toLowerCase()}`} disabled={n >= f.max} onClick={() => step(1)} className={btn}>
                  <Icon name="plus" className="size-3" />
                </button>
                <span className="ml-0.5 text-ink-muted">{f.unit(n)}</span>
              </span>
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

      <div className="mt-1 flex items-center gap-0.5">
        <button
          type="button"
          aria-haspopup="listbox"
          aria-label={`Make: ${def.name}`}
          onClick={(e) => menu.toggle("kind", e.currentTarget)}
          className={cn("flex h-[30px] items-center gap-1.5 rounded-control px-2 text-caption font-medium text-brand-mist transition-colors hover:bg-surface-3", openMenu?.key === "kind" && "bg-surface-3")}
        >
          <Icon name={def.icon} className="size-4" />
          {def.name}
          <Icon name="chevronDown" className="size-3 rotate-180" />
        </button>
        <span className="flex-1" />
        {error && (
          <span role="alert" className="mr-1.5 truncate text-right text-micro text-danger">
            {error}
          </span>
        )}
        {dictation.recording ? (
          <span className="mr-1 flex items-center gap-1.5 text-micro text-danger">
            <span className="size-[7px] animate-pulse rounded-full bg-danger" />
            {dictation.time}
          </span>
        ) : (
          !error && price && <span className="mr-1 text-micro whitespace-nowrap text-ink-faint">{price}</span>
        )}
        <button
          type="button"
          aria-pressed={dictation.recording}
          aria-label={dictation.recording ? "Stop dictating" : "Dictate"}
          data-tip={dictation.recording ? "Stop (Esc cancels)" : dictation.transcribing ? "Writing it down…" : "Dictate"}
          disabled={dictation.transcribing}
          onClick={dictate}
          className={cn(toolBtn, "disabled:opacity-50", dictation.recording && "bg-danger-soft text-danger")}
        >
          <Icon name={dictation.recording ? "stop" : dictation.transcribing ? "refresh" : "mic"} className={cn("size-4", dictation.transcribing && "animate-spin")} />
        </button>
        <button
          type="button"
          aria-label={def.action(vals)}
          data-tip={sendLabel}
          data-tip-pos="end"
          disabled={busy || dictation.transcribing}
          onClick={() => void send()}
          className="flex size-[30px] items-center justify-center rounded-full bg-brand-mist text-canvas transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          <Icon name={busy ? "refresh" : "right"} className={cn("size-4", busy ? "animate-spin" : "-rotate-90")} />
        </button>
      </div>

      {openMenu?.key === "kind" && (
        <Menu
          anchor={openMenu.el}
          onClose={menu.close}
          items={KINDS.map((k) => ({ key: k, label: typeOf(k).name, icon: <Icon name={typeOf(k).icon} className="size-4 text-brand-mist" />, active: k === cmd, onSelect: () => choose(k) }))}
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
