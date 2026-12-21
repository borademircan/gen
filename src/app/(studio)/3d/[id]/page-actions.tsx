"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { IconButton, iconButtonClass, Icon, Input, SubTabs, Textarea } from "@/components/ui";
import { RoundsSelect, VideoSettings, type VideoChoice } from "../three-create";

type Panel = "change" | "video" | "share" | null;
type ShareMode = "off" | "public" | "password";
type Share = { mode: ShareMode; path: string | null };
type Reply = { page?: { id: string }; generation?: { id: string }; share?: Share; error?: string };

/** Under a finished 3D page: change it, record it to a video, share it, open it on its own, or delete it. */
export function PageActions({ id, title, share: initialShare, isPrivate, origin }: { id: string; title: string; share: Share; isPrivate: boolean; origin: string }) {
  const router = useRouter();
  const [panel, setPanel] = useState<Panel>(null);
  const [instruction, setInstruction] = useState("");
  const [rounds, setRounds] = useState(0);
  const [video, setVideo] = useState<VideoChoice>({ duration: 10, ratio: "16:9", resolution: "720p" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [share, setShare] = useState<Share>(initialShare);
  const [shareMode, setShareMode] = useState<ShareMode>(initialShare.mode);
  const [password, setPassword] = useState("");
  const [copied, setCopied] = useState(false);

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
  async function saveShare() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/three/${id}/share`, json({ mode: shareMode, ...(password ? { password } : {}) })).catch(() => null);
    const data = ((await res?.json().catch(() => ({}))) ?? {}) as Reply;
    setBusy(false);
    if (!res?.ok || !data.share) return setError(data.error ?? "Couldn't change sharing. Try again.");
    setShare(data.share);
    setPassword("");
  }
  const shareUrl = share.path ? `${origin}${share.path}` : null;
  function copyLink() {
    if (!shareUrl) return;
    void navigator.clipboard.writeText(shareUrl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }
  const toggle = (p: Panel) => setPanel((cur) => (cur === p ? null : p));

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <IconButton icon="edit" label="Change it" variant={panel === "change" ? "primary" : undefined} onClick={() => toggle("change")} />
        <IconButton icon="render" label="Record a video" variant={panel === "video" ? "primary" : undefined} onClick={() => toggle("video")} />
        <IconButton icon="share" label={isPrivate ? "Share (off while private)" : share.mode === "off" ? "Share" : share.mode === "public" ? "Shared: anyone with the link" : "Shared with a password"} variant={panel === "share" ? "primary" : undefined} onClick={() => toggle("share")} />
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
      {panel === "share" && isPrivate && (
        <p className="glass-2 rounded-card p-3 text-caption text-ink-muted">
          This page is private, so {share.mode === "off" ? "it can't be shared" : "its share link is off"}. Move it out of private to {share.mode === "off" ? "share it" : "turn the link back on"}.
        </p>
      )}
      {panel === "share" && !isPrivate && (
        <div className="glass-2 space-y-3 rounded-card p-3">
          <div className="flex flex-wrap items-center gap-3">
            <SubTabs
              label="Who can open the link"
              value={shareMode}
              onChange={setShareMode}
              items={[
                { value: "off", label: "Not shared", icon: "eyeOff" },
                { value: "public", label: "Anyone with the link", icon: "link" },
                { value: "password", label: "With a password", icon: "lock" },
              ]}
            />
            {shareMode === "password" && (
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={share.mode === "password" ? "New password (blank keeps it)" : "Password"}
                aria-label="Password"
                maxLength={200}
                autoComplete="new-password"
                className="w-56"
              />
            )}
            <IconButton
              icon="check"
              label="Save sharing"
              variant="primary"
              busy={busy}
              disabled={busy || (shareMode === share.mode && !password) || (shareMode === "password" && share.mode !== "password" && password.length < 4)}
              onClick={saveShare}
            />
          </div>
          {shareUrl ? (
            <div className="flex items-center gap-2">
              <Input readOnly value={shareUrl} aria-label="Share link" onFocus={(e) => e.currentTarget.select()} className="flex-1 font-mono" />
              <IconButton icon={copied ? "check" : "copy"} label={copied ? "Copied" : "Copy the link"} onClick={copyLink} />
              <a href={shareUrl} target="_blank" rel="noopener" aria-label="Open the shared page" data-tip="Open the shared page" className={iconButtonClass({})}>
                <Icon name="expand" />
              </a>
            </div>
          ) : (
            <p className="text-caption text-ink-faint">Not shared. A shared page opens full-window for anyone with the link; no Gen account needed.</p>
          )}
        </div>
      )}
      {error && <p className="text-caption text-danger">{error}</p>}
    </div>
  );
}
