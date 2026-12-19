"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { IconButton, iconButtonClass, Icon, Textarea } from "@/components/ui";
import { RoundsSelect, VideoSettings, type VideoChoice } from "../three-create";

type Panel = "change" | "video" | null;
type Reply = { page?: { id: string }; generation?: { id: string }; error?: string };

/** Under a finished 3D page: change it, record it to a video, open it on its own, or delete it. */
export function PageActions({ id, title }: { id: string; title: string }) {
  const router = useRouter();
  const [panel, setPanel] = useState<Panel>(null);
  const [instruction, setInstruction] = useState("");
  const [rounds, setRounds] = useState(0);
  const [video, setVideo] = useState<VideoChoice>({ duration: 10, ratio: "16:9", resolution: "720p" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(url: string, init: RequestInit, go: (data: Reply) => string | null) {
    setBusy(true);
    setError(null);
    const res = await fetch(url, init).catch(() => null);
    const data = ((await res?.json().catch(() => ({}))) ?? {}) as Reply;
    const next = res?.ok ? go(data) : null;
    if (next) return router.push(next);
    setBusy(false);
    setError(data.error ?? "Couldn't do that. Try again.");
  }

  const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const change = () => send(`/api/three/${id}`, json({ instruction, rounds }), (d) => (d.page ? `/3d/${d.page.id}` : null));
  const record = () => send(`/api/three/${id}/video`, json(video), (d) => (d.generation ? `/library/${d.generation.id}` : null));
  const remove = () => {
    if (!window.confirm(`Delete “${title}”? Videos made from it stay in the library.`)) return;
    void send(`/api/three/${id}`, { method: "DELETE" }, () => "/3d");
  };
  const toggle = (p: Panel) => setPanel((cur) => (cur === p ? null : p));

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <IconButton icon="edit" label="Change it" variant={panel === "change" ? "primary" : undefined} onClick={() => toggle("change")} />
        <IconButton icon="render" label="Record a video" variant={panel === "video" ? "primary" : undefined} onClick={() => toggle("video")} />
        <a href={`/api/three/${id}/html`} target="_blank" rel="noopener" aria-label="Open on its own" title="Open on its own" className={iconButtonClass({})}>
          <Icon name="export" />
        </a>
        <IconButton icon="trash" label="Delete this page" variant="danger" onClick={remove} disabled={busy} />
      </div>
      {panel === "change" && (
        <div className="glass-2 flex items-end gap-3 rounded-card p-3">
          <Textarea
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder="Make the sea stormy and add a moon"
            rows={2}
            maxLength={2000}
            className="flex-1"
          />
          <RoundsSelect value={rounds} onChange={setRounds} />
          <IconButton icon="generate" label="Make the change (a new page)" variant="primary" busy={busy} disabled={busy || !instruction.trim()} onClick={change} />
        </div>
      )}
      {panel === "video" && (
        <div className="glass-2 flex items-end gap-3 rounded-card p-3">
          <div className="flex-1">
            <VideoSettings value={video} onChange={setVideo} />
          </div>
          <IconButton icon="render" label="Record it to the library (free)" variant="primary" busy={busy} disabled={busy} onClick={record} />
        </div>
      )}
      {error && <p className="text-caption text-danger">{error}</p>}
    </div>
  );
}
