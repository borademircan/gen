"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge, Button, Field, Input, Select, Textarea } from "@/components/ui";
import type { EpisodeView } from "@/lib/calendar";
import { EPISODE_STATUSES, monthOf, statusOf } from "@/lib/calendar-shared";

type Fields = Pick<EpisodeView, "seriesId" | "number" | "title" | "status" | "publishOn" | "mainIdea" | "script" | "publishedUrl">;

const pick = (e: EpisodeView): Fields => ({
  seriesId: e.seriesId,
  number: e.number,
  title: e.title,
  status: e.status,
  publishOn: e.publishOn,
  mainIdea: e.mainIdea,
  script: e.script,
  publishedUrl: e.publishedUrl,
});

/** The episode's fields; Save sends what changed. Leaving with unsaved changes asks first. */
export function EpisodeForm({ episode, series }: { episode: EpisodeView; series: { id: string; name: string; color: string }[] }) {
  const router = useRouter();
  const [saved, setSaved] = useState<Fields>(() => pick(episode));
  const [f, setF] = useState<Fields>(() => pick(episode));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const changed = (Object.keys(f) as (keyof Fields)[]).filter((k) => f[k] !== saved[k]);
  const dirty = changed.length > 0;
  const set = <K extends keyof Fields>(k: K, v: Fields[K]) => {
    setF((x) => ({ ...x, [k]: v }));
    setNote(null);
  };
  const s = series.find((x) => x.id === f.seriesId);
  const back = f.publishOn ? `/calendar?month=${monthOf(f.publishOn)}` : "/calendar?view=series";

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  async function save() {
    setBusy(true);
    setError(null);
    const body = Object.fromEntries(changed.map((k) => [k, f[k]]));
    const res = await fetch(`/api/episodes/${episode.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { episode?: EpisodeView; error?: string } | undefined;
    setBusy(false);
    if (!res?.ok || !data?.episode) return setError(data?.error ?? "Couldn't save. Try again.");
    setSaved(pick(data.episode));
    setF(pick(data.episode));
    setNote("Saved");
    router.refresh();
  }

  async function remove() {
    if (!confirm(`Delete Ep ${saved.number}${saved.title ? ` “${saved.title}”` : ""}?`)) return;
    setBusy(true);
    const res = await fetch(`/api/episodes/${episode.id}`, { method: "DELETE" }).catch(() => null);
    setBusy(false);
    if (!res?.ok) return setError("Couldn't delete. Try again.");
    router.push(back);
    router.refresh();
  }

  return (
    <form
      className="mx-auto max-w-3xl space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty) void save();
      }}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "s") {
          e.preventDefault();
          if (dirty && !busy) void save();
        }
      }}
    >
      <div className="flex items-center gap-3">
        <Link href={back} className="text-caption text-ink-muted hover:text-ink">
          ‹ Calendar
        </Link>
        <span className="flex min-w-0 items-center gap-2 text-caption text-ink-faint">
          <span className="size-2.5 shrink-0 rounded-full" style={{ background: s?.color }} />
          <span className="truncate">{s?.name}</span>
        </span>
        <Badge dot tone={statusOf(f.status).tone} className="ml-auto">
          {statusOf(f.status).label}
        </Badge>
      </div>

      <div className="grid grid-cols-[6rem_1fr] gap-3">
        <Field label="Episode">
          <Input type="number" min={0} max={9999} value={f.number} onChange={(e) => set("number", Math.max(0, Math.floor(Number(e.target.value) || 0)))} />
        </Field>
        <Field label="Title">
          <Input value={f.title} onChange={(e) => set("title", e.target.value)} placeholder="What is an AI agent, really?" maxLength={200} autoFocus={!episode.title} />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Series">
          <Select value={f.seriesId} onChange={(e) => set("seriesId", e.target.value)}>
            {series.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Status">
          <Select value={f.status} onChange={(e) => set("status", e.target.value)}>
            {EPISODE_STATUSES.map((x) => (
              <option key={x.value} value={x.value}>
                {x.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Goes out on" hint={f.publishOn ? undefined : "Not scheduled"}>
          <Input type="date" value={f.publishOn ?? ""} onChange={(e) => set("publishOn", e.target.value || null)} />
        </Field>
      </div>

      <Field label="Main idea">
        <Textarea value={f.mainIdea} onChange={(e) => set("mainIdea", e.target.value)} placeholder="How a chatbot, an automation and an agent differ" maxLength={2000} className="min-h-20" />
      </Field>

      <Field label="Script">
        <Textarea value={f.script} onChange={(e) => set("script", e.target.value)} placeholder="What you'll say, scene by scene" maxLength={50_000} className="min-h-72 font-mono text-caption" />
      </Field>

      <Field label="Published at" hint="The link once it's out">
        <Input type="url" value={f.publishedUrl} onChange={(e) => set("publishedUrl", e.target.value)} placeholder="https://youtube.com/watch?v=…" />
      </Field>

      <div className="sticky bottom-4 flex items-center gap-3 rounded-card border border-line bg-surface-2/90 px-4 py-3 backdrop-blur">
        <Button variant="danger" icon="trash" onClick={remove} disabled={busy}>
          Delete
        </Button>
        <span className="ml-auto text-caption text-ink-faint">{error ? <span className="text-danger">{error}</span> : dirty ? "Unsaved changes" : note}</span>
        <Button type="submit" variant="primary" busy={busy} disabled={!dirty || busy}>
          Save
        </Button>
      </div>
    </form>
  );
}
