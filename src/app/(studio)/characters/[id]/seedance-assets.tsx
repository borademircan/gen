"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { IconButton, Panel, Textarea } from "@/components/ui";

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
    <Panel title="Seedance (BytePlus portrait assets)" surface="sunken" bodyClassName="space-y-3">
      <p className="max-w-3xl text-caption text-ink-muted">
        Seedance won&apos;t take uploaded photos of real people. Verify and authorize {name}&apos;s likeness in the BytePlus ModelArk
        console (real-human asset library), add their photos there, and paste the asset ids here, one per line (up to {max}). Seedance
        character videos then use them as references instead of a keyframe.{" "}
        <a href={GUIDE} target="_blank" rel="noreferrer" className="text-accent-strong underline underline-offset-2 hover:text-ink">
          BytePlus guide
        </a>
      </p>
      <Textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={3}
        placeholder="asset-20261201120000-abcde"
        className="max-w-md font-mono text-caption"
      />
      <div className="flex items-center gap-3">
        <IconButton icon="check" variant="primary" label={busy ? "Saving…" : "Save asset ids"} busy={busy} onClick={save} disabled={busy} />
        {message && (
          <p role={message.ok ? "status" : "alert"} className={`text-caption ${message.ok ? "text-success" : "text-danger"}`}>
            {message.text}
          </p>
        )}
      </div>
    </Panel>
  );
}
