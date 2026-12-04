"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type Template = { id: string; name: string; description: string };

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
      <button
        onClick={() => (template ? void create(template) : templates ? setOpen(true) : void create())}
        disabled={busy}
        className="rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-black disabled:opacity-50"
      >
        {busy ? "Creating…" : label}
      </button>
      {error && !open && <p className="text-xs text-red-400">{error}</p>}
      {open && templates && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="New board">
          <div className="max-h-[85vh] w-full max-w-2xl space-y-3 overflow-y-auto rounded-xl border border-white/15 bg-neutral-900 p-5">
            <h3 className="font-semibold">New board</h3>
            <div className="grid gap-2 sm:grid-cols-2">
              <button onClick={() => void create()} disabled={busy} className="rounded-lg border border-white/15 p-3 text-left hover:border-white/40 disabled:opacity-50">
                <p className="text-sm font-medium">Blank</p>
                <p className="text-xs text-white/50">Start from an empty board.</p>
              </button>
              {templates.map((t) => (
                <button key={t.id} onClick={() => void create(t.id)} disabled={busy} className="rounded-lg border border-white/15 p-3 text-left hover:border-white/40 disabled:opacity-50">
                  <p className="text-sm font-medium">
                    {t.name}
                    <span className="ml-2 text-[10px] font-normal text-white/40">{t.id.startsWith("app:") ? "app" : "template"}</span>
                  </p>
                  <p className="text-xs text-white/50">{t.description}</p>
                </button>
              ))}
            </div>
            {error && <p className="text-xs text-red-400">{error}</p>}
            <div className="flex justify-end">
              <button onClick={() => setOpen(false)} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/80 hover:bg-white/10">
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
