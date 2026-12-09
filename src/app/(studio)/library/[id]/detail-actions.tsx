"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Icon, IconButton, Spinner, iconButtonClass } from "@/components/ui";
import { postGeneration } from "../../use-generation-streams";

/** Re-run with the same settings; charged like a new request. */
export function RerunButton({ id, estimate }: { id: string; estimate: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function rerun() {
    setError(null);
    setBusy(true);
    const res = await postGeneration(`/api/generations/${id}/rerun`);
    setBusy(false);
    if (res.ok) router.push(`/library/${res.generation.id}`);
    else setError(res.error);
  }

  return (
    <div className="space-y-1">
      <span className="flex items-center gap-2">
        <IconButton icon="refresh" label={busy ? "Starting…" : `Re-run (≈ ${estimate})`} variant="flare" onClick={rerun} disabled={busy} busy={busy} />
        <span className="font-mono text-caption tabular-nums text-ink-muted">≈ {estimate}</span>
      </span>
      {error && (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/** Moves the item into your private library, or back to the shared one. */
export function PrivateButton({ id, isPrivate }: { id: string; isPrivate: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    setError(null);
    setBusy(true);
    const res = await fetch("/api/generations/private", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids: [id], private: !isPrivate }),
    }).catch(() => null);
    setBusy(false);
    if (res?.ok) router.refresh();
    else setError((await res?.json().catch(() => null))?.error ?? "Couldn't move it. Try again.");
  }

  const label = busy ? "Moving…" : isPrivate ? "Move back to Library" : "Move to private";
  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={toggle}
        disabled={busy}
        aria-label={label}
        data-tip={label}
        aria-busy={busy || undefined}
        className={iconButtonClass()}
      >
        {busy ? <Spinner className="size-[18px]" /> : isPrivate ? <Icon name="library" className="size-[18px]" /> : <Icon name="lock" className="size-[18px] shrink-0" />}
      </button>
      {error && (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

