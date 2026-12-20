"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useClaudeQuality } from "@/components/claude-quality";
import { IconButton, iconButtonClass, Icon, Textarea } from "@/components/ui";
import { RoundsSelect } from "../../3d/three-create";

type Reply = { page?: { id: string }; error?: string };

/** Under a finished page: revise it with another prompt (a new version), open it on its own, or delete it. */
export function PageActions({ id, title }: { id: string; title: string }) {
  const router = useRouter();
  const [instruction, setInstruction] = useState("");
  const [rounds, setRounds] = useState(0);
  const [quality] = useClaudeQuality();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(init: RequestInit, go: (data: Reply) => string | null) {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/pages/${id}`, init).catch(() => null);
    const data = ((await res?.json().catch(() => ({}))) ?? {}) as Reply;
    const next = res?.ok ? go(data) : null;
    if (next) return router.push(next);
    setBusy(false);
    setError(data.error ?? "Couldn't do that. Try again.");
  }

  const revise = () =>
    send({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ instruction, rounds, quality }) }, (d) => (d.page ? `/pages/${d.page.id}` : null));
  const remove = () => {
    if (!window.confirm(`Delete “${title}”? Its other versions stay.`)) return;
    void send({ method: "DELETE" }, () => "/pages");
  };

  return (
    <div className="space-y-3">
      <div className="glass-2 flex items-end gap-3 rounded-card p-3">
        <Textarea
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          placeholder="Revise it: make the hero darker, add a pricing section with three plans…"
          rows={2}
          maxLength={2000}
          className="flex-1"
        />
        <RoundsSelect value={rounds} onChange={setRounds} />
        <IconButton icon="generate" label="Revise it (a new version)" variant="primary" busy={busy} disabled={busy || !instruction.trim()} onClick={revise} />
        <a href={`/api/pages/${id}/html`} target="_blank" rel="noopener" aria-label="Open on its own" data-tip="Open on its own" className={iconButtonClass({})}>
          <Icon name="export" />
        </a>
        <IconButton icon="trash" label="Delete this version" variant="danger" onClick={remove} disabled={busy} />
      </div>
      {error && <p className="text-caption text-danger">{error}</p>}
    </div>
  );
}
