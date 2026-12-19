"use client";

import { useRouter } from "next/navigation";
import { useClaudeQuality } from "@/components/claude-quality";
import { useState } from "react";
import { Field, Icon, IconButton, Select, SubTabs, Textarea } from "@/components/ui";

type Mode = "page" | "panorama" | "blender" | "video";

const DURATIONS = [5, 10, 15, 20, 30];
const RATIOS = ["16:9", "9:16", "1:1"];
const RESOLUTIONS = ["720p", "1080p"];

export type VideoChoice = { duration: number; ratio: string; resolution: string };

const ROUNDS = [0, 1, 2, 3, 5];

/** Versions of a new page written side by side; a judge picks the best one (before any fix rounds). */
export function VersionsSelect({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <Select
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      aria-label="Versions"
      title="Versions: several Claude writers make the page side by side, each its own way; Gen runs them all and a judge keeps the best"
      className="w-32"
    >
      {[1, 2, 3].map((n) => (
        <option key={n} value={n}>
          {n === 1 ? "1 version" : `Best of ${n}`}
        </option>
      ))}
    </Select>
  );
}

/** Fix rounds for a page: after writing it, Gen runs it and Claude fixes what it sees, this many times. */
export function RoundsSelect({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <Select
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      aria-label="Fix rounds"
      title="Fix rounds: after writing the page, Gen runs it and Claude fixes errors and anything that looks off, this many times (each round adds a minute or two)"
      className="w-36"
    >
      {ROUNDS.map((n) => (
        <option key={n} value={n}>
          {n === 0 ? "No fix rounds" : `${n} fix round${n === 1 ? "" : "s"}`}
        </option>
      ))}
    </Select>
  );
}

/** Video settings shared by a new 3D video and recording a page. */
export function VideoSettings({ value, onChange }: { value: VideoChoice; onChange: (v: VideoChoice) => void }) {
  return (
    <div className="grid grid-cols-3 gap-3">
      <Field label="Length">
        <Select value={value.duration} onChange={(e) => onChange({ ...value, duration: Number(e.target.value) })}>
          {DURATIONS.map((d) => (
            <option key={d} value={d}>
              {d} s
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Shape">
        <Select value={value.ratio} onChange={(e) => onChange({ ...value, ratio: e.target.value })}>
          {RATIOS.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </Select>
      </Field>
      <Field label="Size">
        <Select value={value.resolution} onChange={(e) => onChange({ ...value, resolution: e.target.value })}>
          {RESOLUTIONS.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </Select>
      </Field>
    </div>
  );
}

/** The prompt box on /3d: an interactive page, or a 3D video straight to the library. */
export function ThreeCreate() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("page");
  const [prompt, setPrompt] = useState("");
  // Gen's one Fast / Best setting (also in the sidebar); the request sends it so this page gets what it shows.
  const [quality, setQuality] = useClaudeQuality();
  const [video, setVideo] = useState<VideoChoice>({ duration: 10, ratio: "16:9", resolution: "720p" });
  const [rounds, setRounds] = useState(0);
  const [variants, setVariants] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A Blender model's reference photo, uploaded to the library first.
  const [photo, setPhoto] = useState<{ id: string; url: string } | null>(null);
  const [uploading, setUploading] = useState(false);

  async function upload(file: File) {
    setError(null);
    setUploading(true);
    const body = new FormData();
    body.append("file", file);
    const res = await fetch("/api/uploads", { method: "POST", body }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { asset?: { id: string; url: string }; error?: string } | undefined;
    if (data?.asset) setPhoto({ id: data.asset.id, url: data.asset.url });
    else setError(data?.error ?? "Upload failed. Try again.");
    setUploading(false);
  }

  async function make() {
    setBusy(true);
    setError(null);
    const req =
      mode !== "video"
        ? fetch("/api/three", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(
              mode === "blender" ? { engine: "blender", prompt, quality, rounds, photoId: photo?.id } : { prompt, quality, rounds, variants, kind: mode === "panorama" ? "panorama" : "scene" },
            ),
          })
        : fetch("/api/three/video", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt, quality, ...video }) });
    const res = await req.catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { page?: { id: string }; generation?: { id: string }; error?: string } | undefined;
    if (data?.page) return router.push(`/3d/${data.page.id}`);
    if (data?.generation) return router.push(`/library/${data.generation.id}`);
    setBusy(false);
    setError(data?.error ?? "Couldn't start it. Try again.");
  }

  return (
    <div className="glass-2 space-y-4 rounded-card p-4 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SubTabs
          label="What to make"
          value={mode}
          onChange={setMode}
          items={[
            { value: "page", label: "Interactive page", icon: "model" },
            { value: "panorama", label: "Panorama", icon: "circle" },
            { value: "blender", label: "Blender model", icon: "layers" },
            { value: "video", label: "Video", icon: "video" },
          ]}
        />
        <SubTabs
          label="Quality"
          value={quality}
          onChange={setQuality}
          items={[
            { value: "fast", label: "Fast", icon: "apps" },
            { value: "best", label: "Best", icon: "sparkles" },
          ]}
        />
      </div>
      <Textarea
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        placeholder={
          mode === "page"
            ? "A low-poly island you can orbit, with a lighthouse whose beam sweeps the sea…"
            : mode === "panorama"
              ? "Standing on a cliff-top temple at sunrise, mountains and clouds all around, lanterns swaying…"
              : mode === "blender"
                ? "A modern two-storey villa with stone and wood walls, floor-to-ceiling glass and an infinity pool…"
                : "A glass perfume bottle turning on a marble plinth, slow camera push-in, warm studio light…"
        }
        rows={3}
        maxLength={4000}
      />
      {mode === "video" && <VideoSettings value={video} onChange={setVideo} />}
      {mode === "blender" && (
        <div className="flex items-center gap-3">
          {photo ? (
            <div className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element -- an uploaded photo's preview */}
              <img src={photo.url} alt="Reference photo" className="h-16 w-24 rounded-chip border border-line object-cover" />
              <button
                type="button"
                aria-label="Remove the photo"
                data-tip="Remove the photo"
                onClick={() => setPhoto(null)}
                className="absolute -top-2 -right-2 flex size-5 items-center justify-center rounded-full bg-surface-2 text-ink-muted shadow-card hover:text-ink"
              >
                <Icon name="x" className="size-3" />
              </button>
            </div>
          ) : (
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-chip border border-dashed border-line-strong px-3 py-2 text-caption text-ink-muted transition-colors hover:text-ink">
              <Icon name="upload" className="size-3.5" />
              {uploading ? "Uploading…" : "Add a photo to build from"}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                disabled={uploading}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void upload(f);
                }}
              />
            </label>
          )}
          <p className="text-caption text-ink-faint">
            {photo ? "Claude builds what's in the photo and compares each render with it. Add notes above if you like." : "Optional: a photo of a building, room or object to recreate."}
          </p>
        </div>
      )}
      <div className="flex items-center justify-between gap-3">
        <p className="text-caption text-ink-faint">
          {mode === "page"
            ? "Claude writes a three.js page you can rotate and click."
            : mode === "panorama"
              ? "Claude builds a 360° world you stand inside: drag to look around, scroll to zoom."
              : mode === "blender"
                ? "Claude writes a Blender script; this server builds the model, renders it with Cycles and shows it in a 3D viewer. A few minutes, more with fix rounds."
                : "Claude builds the scene and this server records it to the library."}{" "}
          {quality === "fast" ? "Fast: Claude writes it straight away." : "Best: Claude thinks it through first, so detailed or very interactive scenes come out better, but it takes longer."}{" "}
          Free on your Claude plan.
        </p>
        <div className="flex shrink-0 items-center gap-2">
        {mode !== "video" && (
          <>
            {mode !== "blender" && <VersionsSelect value={variants} onChange={setVariants} />}
            <RoundsSelect value={rounds} onChange={setRounds} />
          </>
        )}
        <IconButton
          icon="generate"
          label={mode === "video" ? "Make the video" : mode === "panorama" ? "Make the panorama" : mode === "blender" ? "Make the model" : "Make the page"}
          variant="primary"
          size="lg"
          busy={busy}
          disabled={busy || uploading || (!prompt.trim() && !(mode === "blender" && photo))}
          onClick={make}
        />
        </div>
      </div>
      {error && <p className="text-caption text-danger">{error}</p>}
    </div>
  );
}
