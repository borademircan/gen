"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

const GUIDE = "https://docs.byteplus.com/en/docs/modelark/seedance-portrait-asset-guide";

/**
 * BytePlus real-human asset ids for this character. Seedance refuses uploaded photos of real
 * people; it only takes them as assets whose likeness was verified and authorized in ModelArk.
 */
export function SeedanceAssets({ id, name, initial, max }: { id: string; name: string; initial: string[]; max: number }) {
  const router = useRouter();
  const [text, setText] = useState(initial.join("\n"));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function save() {
    setBusy(true);
    setMessage(null);
    const res = await fetch(`/api/characters/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ seedanceAssetIds: text.split(/[\s,]+/).filter(Boolean) }),
    });
    const data = (await res.json().catch(() => ({}))) as { seedanceAssetIds?: string[]; error?: string };
    setBusy(false);
    if (!res.ok) return setMessage({ ok: false, text: data.error ?? "Couldn't save" });
    setText((data.seedanceAssetIds ?? []).join("\n"));
    setMessage({ ok: true, text: data.seedanceAssetIds?.length ? "Saved. Seedance can now use this character." : "Cleared." });
    router.refresh();
  }

  return (
    <section className="space-y-2 rounded-xl border border-white/10 p-4">
      <h3 className="text-sm font-medium text-white/70">Seedance (BytePlus portrait assets)</h3>
      <p className="text-xs text-white/50">
        Seedance won&apos;t take uploaded photos of real people. Verify and authorize {name}&apos;s likeness in the BytePlus ModelArk
        console (real-human asset library), add their photos there, and paste the asset ids here, one per line (up to {max}). Seedance
        character videos then use them as references instead of a keyframe.{" "}
        <a href={GUIDE} target="_blank" rel="noreferrer" className="underline hover:text-white">
          BytePlus guide
        </a>
      </p>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={3}
        placeholder="asset-20261201120000-abcde"
        className="w-full max-w-md resize-y rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 font-mono text-xs"
      />
      <div className="flex items-center gap-3">
        <button onClick={save} disabled={busy} className="rounded-md bg-white px-3 py-1 text-xs font-medium text-black disabled:opacity-50">
          {busy ? "Saving…" : "Save asset ids"}
        </button>
        {message && (
          <p role={message.ok ? "status" : "alert"} className={`text-xs ${message.ok ? "text-emerald-400" : "text-red-400"}`}>
            {message.text}
          </p>
        )}
      </div>
    </section>
  );
}
