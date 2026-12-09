"use client";

import { useState } from "react";
import { estimateSpeechSeconds } from "@/lib/audio";
import type { AssetView, GenerationView } from "@/lib/generations";
import { formatUsd, MICROS } from "@/lib/pricing";
import type { ModelOption } from "../create-image";
import { GenerationCard } from "../generation-card";
import { postGeneration, useGenerationStreams } from "../use-generation-streams";
import { AvatarImagePicker } from "../avatars/avatar-images";
import { VoicePreview } from "../voice-preview";
import { Card, EmptyState, Field, Icon, IconButton, Input, Notice, Section, Select, Spinner, Textarea, iconButtonClass } from "@/components/ui";

const MARGIN = 1.15; // same headroom the server reserves

/** images: the avatar's faces in order; the first (the portrait) is the default. */
export type AvatarOption = { id: string; name: string; portrait: AssetView; images: AssetView[]; voiceModelId: string; voice: string; voiceLabel: string };

export function TalkForm({
  voiceModels,
  talkModels,
  faces,
  initial,
  avatar,
}: {
  voiceModels: ModelOption[];
  talkModels: ModelOption[];
  faces: AssetView[];
  initial: GenerationView[];
  /** When set, the face and voice come from the avatar ("New post"). */
  avatar?: AvatarOption;
}) {
  const { items, add } = useGenerationStreams(initial);
  const [talkModelId, setTalkModelId] = useState(talkModels.find((m) => m.tier === "budget")?.id ?? talkModels[0]?.id ?? "");
  const [face, setFace] = useState<AssetView | null>(avatar?.portrait ?? null);
  const [mode, setMode] = useState<"script" | "upload">("script");
  const [voiceModelId, setVoiceModelId] = useState(avatar?.voiceModelId ?? voiceModels[0]?.id ?? "");
  const [voice, setVoice] = useState(avatar?.voice ?? voiceModels[0]?.capabilities.voices?.[0]?.id ?? "");
  const [script, setScript] = useState("");
  const [idea, setIdea] = useState("");
  const [seconds, setSeconds] = useState(20);
  const [track, setTrack] = useState<AssetView | null>(null);
  const [busy, setBusy] = useState<null | "script" | "optimize" | "upload" | "submit">(null);
  // The script before the last Optimize, so it can be undone; and whether tags were added.
  const [before, setBefore] = useState<{ script: string; tags: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const talkModel = talkModels.find((m) => m.id === talkModelId);
  const voiceModel = voiceModels.find((m) => m.id === voiceModelId);
  const speechSeconds = mode === "upload" ? (track?.durationS ?? 0) : script.trim() ? estimateSpeechSeconds(script) : 0;
  const ttsMicros = mode === "script" && voiceModel ? Math.round((script.length / 1000) * voiceModel.pricing.usd * MICROS) : 0;
  const talkMicros = talkModel
    ? Math.round(Math.ceil(speechSeconds * (mode === "script" ? MARGIN : 1)) * talkModel.pricing.usd * MICROS)
    : 0;
  const estimate = ttsMicros + talkMicros;

  async function writeScript() {
    setError(null);
    setBusy("script");
    try {
      const res = await fetch("/api/scripts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idea, seconds, avatarId: avatar?.id }),
      });
      const data = await res.json();
      if (!res.ok) setError(data.error ?? "Couldn't write a script");
      else setScript(data.script);
    } catch {
      setError("Network error. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function optimize() {
    setError(null);
    setBusy("optimize");
    try {
      const res = await fetch("/api/scripts/optimize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ script, voiceModelId, avatarId: avatar?.id }),
      });
      const data = await res.json();
      if (!res.ok) setError(data.error ?? "Couldn't optimize the script");
      else {
        setBefore({ script, tags: Boolean(data.tags) });
        setScript(data.script);
      }
    } catch {
      setError("Network error. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function upload(file: File, kind: "image" | "audio") {
    setError(null);
    setBusy("upload");
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch(`/api/uploads${kind === "audio" ? "?kind=audio" : ""}`, { method: "POST", body });
      const data = await res.json();
      if (!res.ok) setError(data.error ?? "Upload failed");
      else if (kind === "audio") setTrack(data.asset);
      else setFace(data.asset);
    } catch {
      setError("Upload failed. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!face || !talkModel) return;
    setError(null);
    setBusy("submit");
    const res = await postGeneration("/api/talk", {
      talkModelId,
      imageAssetId: face.id,
      avatarId: avatar?.id,
      ...(mode === "upload" ? { audioAssetId: track?.id } : { script, voiceModelId, voice }),
    });
    setBusy(null);
    if (res.ok) add(res.generation);
    else setError(res.error);
  }

  if (talkModels.length === 0) {
    return (
      <Notice tone="warning">
        No talking-clip model is available. Add a fal key on the Keys page (or ENABLE_MOCK_PROVIDER=1 for development).
      </Notice>
    );
  }

  const label = "text-caption font-medium text-ink-muted";
  const uploadLabel = `${iconButtonClass()} cursor-pointer`;

  return (
    <div className="space-y-(--space-section)">
      <Card surface="glass">
        <form onSubmit={submit} className="space-y-5">
          {!avatar && (
            <div className="space-y-2">
              <p className={label}>Face</p>
              <div className="flex flex-wrap items-center gap-2">
                {face && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={face.url} alt="Selected face" className="size-14 rounded-control object-cover ring-2 ring-accent ring-offset-2 ring-offset-surface-2" />
                )}
                <label data-tip="Upload photo" className={uploadLabel}>
                  {busy === "upload" ? <Spinner className="size-[18px]" /> : <Icon name="upload" className="size-[18px]" />}
                  <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="Upload photo" className="sr-only" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0], "image")} />
                </label>
              </div>
              <ul className="flex flex-wrap gap-1.5">
                {faces.slice(0, 16).map((a) => (
                  <li key={a.id}>
                    <button type="button" onClick={() => setFace(a)} aria-label="Use this image as the face" className={`block overflow-hidden rounded-chip transition-opacity duration-(--dur-fast) ${face?.id === a.id ? "ring-2 ring-accent" : "opacity-60 hover:opacity-100"}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={a.url} alt="" className="size-12 object-cover" />
                    </button>
                  </li>
                ))}
              </ul>
              <p className="text-caption text-ink-faint">Works best with a clear, front-facing photo of one person.</p>
            </div>
          )}

          {avatar && <AvatarImagePicker images={avatar.images} value={face?.id} onChange={setFace} name={avatar.name} />}

          {avatar ? (
            <div className="space-y-2">
              <p className={label}>Idea for this post</p>
              <div className="flex flex-wrap items-center gap-2">
                <Input value={idea} onChange={(e) => setIdea(e.target.value)} maxLength={500} placeholder="e.g. three tips for better sleep" aria-label="Idea" className="min-w-64 flex-1" />
                <Select value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} aria-label="Length" className="w-32">
                  {[15, 20, 30].map((s) => (
                    <option key={s} value={s}>
                      about {s} s
                    </option>
                  ))}
                </Select>
                <IconButton icon="wand" label={busy === "script" ? "Writing…" : "Write script"} busy={busy === "script"} onClick={writeScript} disabled={!idea.trim() || busy !== null} />
              </div>
              <p className="text-caption text-ink-faint">Claude writes it in {avatar.name}&apos;s voice (about a cent). Edit it below before generating.</p>
            </div>
          ) : (
            <div className="inline-flex items-center gap-0.5 rounded-control border border-line bg-surface-1 p-0.5">
              {(["script", "upload"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`inline-flex h-7 items-center rounded-[10px] px-3 text-caption font-medium whitespace-nowrap transition-colors duration-(--dur-fast) ${mode === m ? "bg-surface-4 text-ink shadow-card" : "text-ink-muted hover:text-ink"}`}
                >
                  {m === "script" ? "Type a script" : "Upload a voice track"}
                </button>
              ))}
            </div>
          )}

          {mode === "script" ? (
            <>
              <Textarea value={script} onChange={(e) => { setScript(e.target.value); setBefore(null); }} rows={5} maxLength={3000} placeholder="What should they say?" aria-label="Script" />
              <div className="flex flex-wrap items-center gap-3 text-caption text-ink-muted">
                <IconButton
                  icon="sparkles"
                  size="sm"
                  label={busy === "optimize" ? "Optimizing…" : "Optimize: Claude rewrites it to sound spoken, not read"}
                  busy={busy === "optimize"}
                  onClick={optimize}
                  disabled={!script.trim() || busy !== null}
                />
                {before ? (
                  <>
                    <span>{before.tags ? "Rewritten to sound spoken, with ElevenLabs tags for breaths and delivery." : "Rewritten to sound spoken (this voice can't use tags, so none were added)."}</span>
                    <button type="button" onClick={() => { setScript(before.script); setBefore(null); }} aria-label="Undo" data-tip="Undo" className={iconButtonClass({ size: "sm", variant: "ghost" })}>
                      <Icon name="undo" className="size-3.5 shrink-0" />
                    </button>
                  </>
                ) : (
                  <span>Claude makes it sound spoken; with ElevenLabs v3 or v4 it also adds tags like [sighs].</span>
                )}
              </div>
              {!avatar && (
                <div className="flex flex-wrap items-end gap-3">
                  <Field label="Voice model" className="min-w-48">
                    <Select value={voiceModelId} onChange={(e) => { setVoiceModelId(e.target.value); setVoice(voiceModels.find((m) => m.id === e.target.value)?.capabilities.voices?.[0]?.id ?? ""); }}>
                      {voiceModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Voice" className="min-w-48">
                    <Select value={voice} onChange={(e) => setVoice(e.target.value)}>
                      {(voiceModel?.capabilities.voices ?? []).map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <VoicePreview voiceModelId={voiceModelId} voice={voice} />
                </div>
              )}
              {avatar && (
                <p className="text-caption text-ink-muted">
                  Voice: {avatar.voiceLabel} <VoicePreview voiceModelId={avatar.voiceModelId} voice={avatar.voice} />
                </p>
              )}
            </>
          ) : (
            <div className="flex items-center gap-3 text-body">
              <label data-tip={busy === "upload" ? "Uploading…" : "Choose MP3 or WAV"} className={uploadLabel}>
                {busy === "upload" ? <Spinner className="size-[18px]" /> : <Icon name="music" className="size-[18px]" />}
                <input type="file" accept="audio/mpeg,audio/wav,.mp3,.wav" aria-label={busy === "upload" ? "Uploading…" : "Choose MP3 or WAV"} className="sr-only" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0], "audio")} />
              </label>
              {track && <span className="font-mono tabular-nums text-ink-muted">{track.durationS} s track ready</span>}
            </div>
          )}

          <div className="flex flex-wrap items-end gap-3 border-t border-line pt-4">
            <Field label="Video model" className="min-w-48">
              <Select value={talkModelId} onChange={(e) => setTalkModelId(e.target.value)}>
                {talkModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="ml-auto flex items-center gap-3">
              <span className="font-mono text-body tabular-nums text-ink-muted" title="Voice + video, from published prices; the clip is billed by its actual length">
                {speechSeconds ? `≈ ${speechSeconds} s · ≈ ${formatUsd(estimate)}` : ""}
              </span>
              <IconButton
                type="submit"
                icon="sparkles"
                variant="flare"
                size="lg"
                label={busy === "submit" ? "Starting…" : "Make clip"}
                busy={busy === "submit"}
                disabled={busy !== null || !face || (mode === "script" ? !script.trim() || !voice : !track)}
              />
            </div>
          </div>
          {talkModel?.description && <p className="text-caption text-ink-muted">{talkModel.description}</p>}
          {error && <Notice tone="danger">{error}</Notice>}
        </form>
      </Card>

      <Section title={avatar ? `${avatar.name}'s clips` : "Recent talking clips"}>
        {items.length === 0 && <EmptyState icon="talk" title="Nothing yet." />}
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((g) => (
            <GenerationCard key={g.id} g={g} />
          ))}
        </ul>
      </Section>
    </div>
  );
}

