"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useClaudeQuality } from "@/components/claude-quality";
import { IconButton, SubTabs, Textarea } from "@/components/ui";
import { RoundsSelect } from "../3d/three-create";

/** The prompt box on /pages: Claude writes a new webpage from it. */
export function PagesCreate() {
  const router = useRouter();
  const [prompt, setPrompt] = useState("");
  // Gen's one Fast / Best setting (also in the sidebar); the request sends it so this page gets what it shows.
  const [quality, setQuality] = useClaudeQuality();
  const [rounds, setRounds] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function make() {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/pages", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt, quality, rounds }) }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { page?: { id: string }; error?: string } | undefined;
    if (data?.page) return router.push(`/pages/${data.page.id}`);
    setBusy(false);
    setError(data?.error ?? "Couldn't start it. Try again.");
  }

  return (
    <div className="glass-2 space-y-4 rounded-card p-4 shadow-card">
      <div className="flex flex-wrap items-center justify-end gap-3">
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
        placeholder="A landing page for a small coffee roastery in Lisbon: hero, our beans, brewing guide, visit us, newsletter sign-up…"
        rows={3}
        maxLength={4000}
      />
      <div className="flex items-center justify-between gap-3">
        <p className="text-caption text-ink-faint">
          Claude writes a complete webpage (HTML, CSS and JavaScript in one file) that runs right here.{" "}
          {quality === "fast" ? "Fast: Claude writes it straight away." : "Best: Claude thinks it through first, so bigger pages come out better, but it takes longer."} Free on
          your Claude plan.
        </p>
        <div className="flex shrink-0 items-center gap-2">
          <RoundsSelect value={rounds} onChange={setRounds} />
          <IconButton icon="generate" label="Make the page" variant="primary" size="lg" busy={busy} disabled={busy || !prompt.trim()} onClick={make} />
        </div>
      </div>
      {error && <p className="text-caption text-danger">{error}</p>}
    </div>
  );
}
