"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Field, IconButton, Select, SubTabs, Textarea } from "@/components/ui";

type Mode = "page" | "video";

const DURATIONS = [5, 10, 15, 20, 30];
const RATIOS = ["16:9", "9:16", "1:1"];
const RESOLUTIONS = ["720p", "1080p"];

export type VideoChoice = { duration: number; ratio: string; resolution: string };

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
  const [video, setVideo] = useState<VideoChoice>({ duration: 10, ratio: "16:9", resolution: "720p" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function make() {
    setBusy(true);
    setError(null);
    const req =
      mode === "page"
        ? fetch("/api/three", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt }) })
        : fetch("/api/generations", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ kind: "video", modelId: "three-video", prompt, generateAudio: false, ...video }),
          });
    const res = await req.catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { page?: { id: string }; generation?: { id: string }; error?: string } | undefined;
    if (data?.page) return router.push(`/3d/${data.page.id}`);
    if (data?.generation) return router.push(`/library/${data.generation.id}`);
    setBusy(false);
    setError(data?.error ?? "Couldn't start it. Try again.");
  }

  return (
    <div className="glass-2 space-y-4 rounded-card p-4 shadow-card">
      <SubTabs
        label="What to make"
        value={mode}
        onChange={setMode}
        items={[
          { value: "page", label: "Interactive page", icon: "model" },
          { value: "video", label: "Video", icon: "video" },
        ]}
      />
      <Textarea
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        placeholder={
          mode === "page"
            ? "A low-poly island you can orbit, with a lighthouse whose beam sweeps the sea…"
            : "A glass perfume bottle turning on a marble plinth, slow camera push-in, warm studio light…"
        }
        rows={3}
        maxLength={4000}
      />
      {mode === "video" && <VideoSettings value={video} onChange={setVideo} />}
      <div className="flex items-center justify-between gap-3">
        <p className="text-caption text-ink-faint">
          {mode === "page"
            ? "Claude writes a three.js page you can rotate and click. Free on your Claude plan; takes a minute or two."
            : "Claude builds the scene and this server records it. Free on your Claude plan; takes a few minutes, then it's in the library."}
        </p>
        <IconButton
          icon="generate"
          label={mode === "page" ? "Make the page" : "Make the video"}
          variant="primary"
          size="lg"
          busy={busy}
          disabled={busy || !prompt.trim()}
          onClick={make}
        />
      </div>
      {error && <p className="text-caption text-danger">{error}</p>}
    </div>
  );
}
