"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Badge, Button, Field, IconButton, IconLink, Input, Select, Textarea, cn } from "@/components/ui";
import type { EpisodeView } from "@/lib/calendar";
import { CAPTION_PLATFORMS, EPISODE_STATUSES, fieldProblem, hashtagCount, monthOf, platformOf, statusOf, tagList, type Captions } from "@/lib/calendar-shared";
import type { PublishingView } from "@/lib/social/posts";
import { Publishing } from "./publishing";

type Fields = Pick<EpisodeView, "seriesId" | "number" | "title" | "status" | "publishOn" | "mainIdea" | "script" | "publishedUrl" | "platforms" | "captions">;

const pick = (e: EpisodeView): Fields => ({
  seriesId: e.seriesId,
  number: e.number,
  title: e.title,
  status: e.status,
  publishOn: e.publishOn,
  mainIdea: e.mainIdea,
  script: e.script,
  publishedUrl: e.publishedUrl,
  platforms: e.platforms,
  captions: e.captions,
});

const same = (a: Fields[keyof Fields], b: Fields[keyof Fields]) => (typeof a === "object" && a !== null ? JSON.stringify(a) === JSON.stringify(b) : a === b);

/** The episode's fields; Save sends what changed. Leaving with unsaved changes asks first. */
export function EpisodeForm({
  episode,
  series,
  content,
  publishing,
}: {
  episode: EpisodeView;
  series: { id: string; name: string; color: string }[];
  /** What is linked to the episode (rendered on the server). */
  content: ReactNode;
  publishing: PublishingView;
}) {
  const router = useRouter();
  const [saved, setSaved] = useState<Fields>(() => pick(episode));
  const [f, setF] = useState<Fields>(() => pick(episode));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const changed = (Object.keys(f) as (keyof Fields)[]).filter((k) => !same(f[k], saved[k]));
  const dirty = changed.length > 0;
  const set = <K extends keyof Fields>(k: K, v: Fields[K]) => {
    setF((x) => ({ ...x, [k]: v }));
    setNote(null);
  };
  // Going out changes the episode on the server (its status and link): shown here unless you're mid-edit.
  const [seen, setSeen] = useState(episode.updatedAt);
  if (episode.updatedAt !== seen && !dirty) {
    setSeen(episode.updatedAt);
    setSaved(pick(episode));
    setF(pick(episode));
  }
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

  const [drafting, setDrafting] = useState<string | null>(null);
  /** The field just copied ("platform.field"), shown as a check for a moment. */
  const [copied, setCopied] = useState<string | null>(null);
  async function copy(id: string, value: string) {
    try {
      await navigator.clipboard.writeText(value.trim());
      setCopied(id);
      setTimeout(() => setCopied((c) => (c === id ? null : c)), 1500);
    } catch {
      setError("Couldn't copy. Select the text and copy it instead.");
    }
  }
  const caption = (platform: string, field: string) => f.captions[platform]?.[field] ?? "";
  const setCaption = (platform: string, field: string, value: string) =>
    set("captions", { ...f.captions, [platform]: { ...f.captions[platform], [field]: value } } as Captions);

  /** Adds a platform (at the end), or takes it off after asking if it has text. */
  function togglePlatform(key: string) {
    if (!f.platforms.includes(key)) return set("platforms", [...f.platforms, key]);
    const label = platformOf(key)?.label ?? key;
    if (Object.values(f.captions[key] ?? {}).some((v) => v.trim()) && !confirm(`Take ${label} off this episode? Its text goes when you save.`)) return;
    set("platforms", f.platforms.filter((k) => k !== key));
  }
  const problems = f.platforms.flatMap((k) => {
    const p = platformOf(k);
    return p ? p.fields.map((x) => fieldProblem(p, x, caption(k, x.key))).filter(Boolean) : [];
  });

  /** Claude drafts the platform's fields from what is saved; they fill the form, unsaved. */
  async function draft(platform: string) {
    if (dirty && changed.some((k) => k !== "captions" && k !== "platforms")) return setError("Save first, so Claude drafts from what you've written.");
    setDrafting(platform);
    setError(null);
    const res = await fetch(`/api/episodes/${episode.id}/captions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ platform }) }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { fields?: Record<string, string>; error?: string } | undefined;
    setDrafting(null);
    if (!res?.ok || !data?.fields) return setError(data?.error ?? "Couldn't draft that. Try again.");
    set("captions", { ...f.captions, [platform]: data.fields } as Captions);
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
      className="mx-auto max-w-3xl space-y-6 pb-40"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty && !problems.length) void save();
      }}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "s") {
          e.preventDefault();
          if (dirty && !busy && !problems.length) void save();
        }
      }}
    >
      {/* Pinned at the top: the make box floats over the bottom of every page. */}
      <div className="sticky top-2 z-10 flex items-center gap-3 rounded-card border border-line bg-surface-2/90 px-4 py-2.5 backdrop-blur">
        <Link href={back} className="text-caption text-ink-muted hover:text-ink">
          ‹ Calendar
        </Link>
        <span className="flex min-w-0 items-center gap-2 text-caption text-ink-faint">
          <span className="size-2.5 shrink-0 rounded-full" style={{ background: s?.color }} />
          <span className="truncate">{s?.name}</span>
        </span>
        <Badge dot tone={statusOf(f.status).tone}>
          {statusOf(f.status).label}
        </Badge>
        <span className="ml-auto truncate text-caption text-ink-faint">{error ? <span className="text-danger">{error}</span> : dirty ? "Unsaved changes" : note}</span>
        <IconLink icon="download" label="Download all (as saved)" tip="bottom" variant="ghost" href={`/api/episodes/${episode.id}/download`} download />
        <IconButton icon="trash" label="Delete episode" tip="bottom" variant="ghost" onClick={remove} disabled={busy} />
        <Button type="submit" variant="primary" size="sm" busy={busy} disabled={!dirty || busy || problems.length > 0}>
          Save
        </Button>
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

      <section className="space-y-3">
        <h2 className="text-body font-medium text-ink">Content</h2>
        {content}
      </section>

      <section className="space-y-4">
        <h2 className="text-body font-medium text-ink">Captions</h2>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Posts to">
          <span className="mr-1 text-caption text-ink-muted">Posts to</span>
          {CAPTION_PLATFORMS.map((p) => {
            const on = f.platforms.includes(p.key);
            return (
              <button
                key={p.key}
                type="button"
                aria-pressed={on}
                title={on ? `Take ${p.label} off this episode` : `Add ${p.label}`}
                onClick={() => togglePlatform(p.key)}
                className={cn(
                  "rounded-full border px-2.5 py-1 text-caption",
                  on ? "border-accent/50 bg-accent-soft text-ink" : "border-dashed border-line-strong text-ink-faint hover:text-ink",
                )}
              >
                {on ? "✓ " : "+ "}
                {p.label}
              </button>
            );
          })}
        </div>
        {f.platforms.length === 0 && <p className="text-caption text-ink-faint">Pick where this episode goes to write its captions.</p>}
        {f.platforms.map((k) => platformOf(k)).filter((p) => p !== undefined).map((p) => (
          <div key={p.key} className="space-y-3 rounded-card border border-line p-4">
            <div className="flex items-center gap-2">
              <h3 className="text-caption font-medium text-ink-soft">{p.label}</h3>
              <Button size="sm" variant="ghost" icon="sparkles" className="ml-auto" busy={drafting === p.key} disabled={drafting !== null || busy} onClick={() => void draft(p.key)}>
                Draft with Claude
              </Button>
              <IconButton icon="x" label={`Take ${p.label} off this episode`} tip="bottom" variant="ghost" size="sm" onClick={() => togglePlatform(p.key)} />
            </div>
            {p.fields.map((x) => {
              const value = caption(p.key, x.key);
              const count = x.maxHashtags ? `${hashtagCount(value)} / ${x.maxHashtags} hashtags · ` : x.kind === "tags" ? `${tagList(value).length} tags · ` : "";
              const hint = `${x.hint} · ${count}${value.length.toLocaleString("en")} / ${x.max.toLocaleString("en")}`;
              const id = `${p.key}.${x.key}`;
              return (
                <div key={x.key} className="relative">
                  <Field label={x.label} hint={hint} error={fieldProblem(p, x, value) ?? undefined}>
                    {x.long ? (
                      <Textarea value={value} onChange={(e) => setCaption(p.key, x.key, e.target.value)} maxLength={x.max} className="min-h-32" />
                    ) : (
                      <Input type={x.kind === "url" ? "url" : "text"} value={value} onChange={(e) => setCaption(p.key, x.key, e.target.value)} maxLength={x.max} />
                    )}
                  </Field>
                  {/* Each field is ready to paste into the platform's own box of the same name. */}
                  <IconButton
                    icon={copied === id ? "check" : "copy"}
                    label={copied === id ? "Copied" : `Copy the ${p.label} ${x.label.toLowerCase()}`}
                    tip="end"
                    variant="ghost"
                    size="sm"
                    disabled={!value.trim()}
                    onClick={() => void copy(id, value)}
                    className="absolute -top-1.5 right-0"
                  />
                </div>
              );
            })}
          </div>
        ))}
      </section>

      <Publishing episodeId={episode.id} publishOn={saved.publishOn} platforms={saved.platforms} dirty={dirty} view={publishing} />

      <Field label="Published at" hint="The link once it's out">
        <Input type="url" value={f.publishedUrl} onChange={(e) => set("publishedUrl", e.target.value)} placeholder="https://youtube.com/watch?v=…" />
      </Field>

    </form>
  );
}
