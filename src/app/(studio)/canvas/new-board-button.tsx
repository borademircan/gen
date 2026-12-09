"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, IconButton } from "@/components/ui";

type Template = { id: string; name: string; description: string };

const tile =
  "space-y-1 rounded-card border border-line bg-surface-2/70 p-3.5 text-left transition-colors duration-(--dur-fast) hover:border-line-strong hover:bg-surface-3 disabled:opacity-50";

/**
 * "New board": with `templates`, opens a picker (blank, presets, apps); with `template`, starts
 * straight from that one (e.g. "Open as board" on an app page).
 */
export function NewBoardButton({ templates, template, label = "New board" }: { templates?: Template[]; template?: string; label?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(from?: string) {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/canvases", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(from ? { template: from } : {}) });
    const data = (await res.json().catch(() => ({}))) as { canvas?: { id: string }; error?: string };
    if (data.canvas) return router.push(`/canvas/${data.canvas.id}`);
    setBusy(false);
    setError(data.error ?? "Couldn't create the board");
  }

  return (
    <>
      <IconButton
        icon={template ? "canvas" : "plus"}
        label={busy ? "Creating…" : label}
        variant="primary"
        tip="end"
        busy={busy}
        onClick={() => (template ? void create(template) : templates ? setOpen(true) : void create())}
        disabled={busy}
      />
      {error && !open && <p className="text-caption text-danger">{error}</p>}
      {open && templates && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-canvas/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="New board">
          <div className="glass-3 max-h-[85vh] w-full max-w-2xl animate-rise space-y-4 overflow-y-auto rounded-panel p-6 text-ink">
            <h3 className="text-title font-semibold">New board</h3>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <button onClick={() => void create()} disabled={busy} className={tile}>
                <p className="text-body font-medium text-ink">Blank</p>
                <p className="text-caption text-ink-muted">Start from an empty board.</p>
              </button>
              {templates.map((t) => (
                <button key={t.id} onClick={() => void create(t.id)} disabled={busy} className={tile}>
                  <p className="text-body font-medium text-ink">
                    {t.name}
                    <span className="ml-2 rounded-chip bg-surface-3 px-1.5 py-0.5 text-micro font-normal text-ink-muted">{t.id.startsWith("app:") ? "app" : "template"}</span>
                  </p>
                  <p className="text-caption text-ink-muted">{t.description}</p>
                </button>
              ))}
            </div>
            {error && <p className="text-caption text-danger">{error}</p>}
            <div className="flex justify-end">
              <Button variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
