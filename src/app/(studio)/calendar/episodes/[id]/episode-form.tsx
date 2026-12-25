"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Button, Field, Icon, IconButton, IconLink, Input, Select, StatusDot, Tabs, Textarea, cn } from "@/components/ui";
import type { EpisodeView } from "@/lib/calendar";
import { EPISODE_STATUSES, fieldProblem, monthOf, platformOf, statusOf, type Captions } from "@/lib/calendar-shared";
import type { PublishingView } from "@/lib/social/posts";
import { EpisodePosts } from "./episode-posts";
import { usePostUpdates } from "./publishing";

type Fields = Pick<EpisodeView, "seriesId" | "number" | "title" | "status" | "publishOn" | "mainIdea" | "script" | "platforms" | "captions">;

const TABS = [
  { value: "script", label: "Idea & script" },
  { value: "media", label: "Media" },
  { value: "posts", label: "Posts" },
] as const;
type Tab = (typeof TABS)[number]["value"];

const pick = (e: EpisodeView): Fields => ({
  seriesId: e.seriesId,
  number: e.number,
  title: e.title,
  status: e.status,
  publishOn: e.publishOn,
  mainIdea: e.mainIdea,
  script: e.script,
  platforms: e.platforms,
  captions: e.captions,
});

const same = (a: Fields[keyof Fields], b: Fields[keyof Fields]) => (typeof a === "object" && a !== null ? JSON.stringify(a) === JSON.stringify(b) : a === b);

/** The episode's page: what it is at the top, then a tab each for its script, media and posts. Save sends what changed; leaving with unsaved changes asks first. */
export function EpisodeForm({
  episode,
  series,
  cover,
  has,
  content,
  publishing,
}: {
  episode: EpisodeView;
  series: { id: string; name: string; color: string }[];
  cover: string | null;
  /** What is linked to it. */
  has: { video: boolean; thumbnail: boolean };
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
  usePostUpdates(publishing);

  // The tab is in the address, so a reload or a link keeps it. Without one: the posts once there's a video, else the script.
  const asked = useSearchParams().get("tab");
  const [first] = useState<Tab>(has.video ? "posts" : "script");
  const tab = TABS.find((t) => t.value === asked)?.value ?? first;
  const show = (t: Tab) => window.history.replaceState(null, "", `?tab=${t}`);

  const changed = (Object.keys(f) as (keyof Fields)[]).filter((k) => !same(f[k], saved[k]));
  const dirty = changed.length > 0;
  const set = <K extends keyof Fields>(k: K, v: Fields[K]) => {
    setF((x) => ({ ...x, [k]: v }));
    setNote(null);
  };
  // Going out changes the episode on the server (its status): shown here unless you're mid-edit.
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

  const caption = (platform: string, field: string) => f.captions[platform]?.[field] ?? "";
  const problem = f.platforms.flatMap((k) => platformOf(k)?.fields.map((x) => fieldProblem(platformOf(k)!, x, caption(k, x.key))) ?? []).find(Boolean);
  const canSave = dirty && !busy && !problem;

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
  /** Claude drafts the platform's fields from what is saved; they fill the form, unsaved. */
  async function draft(platform: string) {
    if (dirty && changed.some((k) => k !== "captions" && k !== "platforms")) return setError("Save first, so Claude drafts from what you've written.");
    setDrafting(platform);
    setError(null);
    const res = await fetch(`/api/episodes/${episode.id}/captions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ platform }) }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { fields?: Record<string, string>; error?: string } | undefined;
    setDrafting(null);
    const fields = data?.fields;
    if (!res?.ok || !fields) return setError(data?.error ?? "Couldn't draft that. Try again.");
    setF((x) => ({ ...x, captions: { ...x.captions, [platform]: fields } as Captions }));
    setNote(null);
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

  const written = f.platforms.filter((k) => caption(k, platformOf(k)?.fields[0].key ?? "").trim()).length;
  const parts: { label: string; done: boolean; tab: Tab }[] = [
    { label: "Video", done: has.video, tab: "media" },
    { label: "Thumbnail", done: has.thumbnail, tab: "media" },
    { label: f.platforms.length ? `Captions ${written} of ${f.platforms.length}` : "Captions", done: written > 0 && written === f.platforms.length, tab: "posts" },
  ];
  const message = error ?? problem;

  return (
    <form
      noValidate
      className="@container pb-40"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSave) void save();
      }}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "s") {
          e.preventDefault();
          if (canSave) void save();
        }
      }}
    >
      {/* Pinned at the top: the make box floats over the bottom of every page. */}
      <div className="sticky top-14 z-10 flex items-center gap-2 lg:top-2 rounded-card border border-line bg-surface-2/90 py-2 pr-2 pl-4 backdrop-blur">
        <Link href={back} className="shrink-0 text-body text-ink-muted hover:text-ink">
          ‹ Calendar
        </Link>
        <span role="status" className={cn("ml-auto min-w-0 truncate px-2 text-caption", message ? "text-danger" : "text-ink-muted")} title={message ?? undefined}>
          {message ?? (dirty ? "Unsaved changes" : note)}
        </span>
        <IconLink icon="download" label="Download all (as saved)" tip="bottom" variant="ghost" href={`/api/episodes/${episode.id}/download`} download />
        <IconButton icon="trash" label="Delete episode" tip="bottom" variant="ghost" onClick={remove} disabled={busy} />
        <Button type="submit" variant="primary" size="sm" busy={busy} disabled={!canSave}>
          Save
        </Button>
      </div>

      <header className="mt-6 flex items-start gap-4 @2xl:gap-6">
        <button type="button" onClick={() => show("media")} aria-label="Show the media" className="w-20 shrink-0 overflow-hidden rounded-control border border-line bg-surface-1 hover:border-line-strong @2xl:w-36">
          {cover ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={cover} alt="" className="block max-h-64 w-full object-cover" />
          ) : (
            <span className="flex aspect-[4/5] items-center justify-center text-ink-faint">
              <Icon name="image" className="size-7" />
            </span>
          )}
        </button>
        <div className="min-w-0 flex-1">
          <p className="flex min-w-0 items-center gap-2 text-body text-ink-muted">
            <StatusDot color={s?.color} />
            <span className="truncate">{s?.name}</span>
            <span className="shrink-0">· Episode {f.number}</span>
          </p>
          <textarea
            aria-label="Title"
            rows={1}
            value={f.title}
            onChange={(e) => set("title", e.target.value.replace(/\s*\n\s*/g, " "))}
            onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && e.preventDefault()}
            placeholder="Give it a title"
            maxLength={200}
            autoFocus={!episode.title}
            className="-mx-2 mt-1 block field-sizing-content w-[calc(100%+1rem)] resize-none rounded-control border border-transparent bg-transparent px-2 py-1 text-title font-semibold text-ink outline-none placeholder:text-ink-faint hover:border-line focus:border-line-focus @2xl:text-headline"
          />
          <ul className="mt-3 flex flex-wrap gap-2" aria-label="What it needs">
            {parts.map((p) => (
              <li key={p.label}>
                <button
                  type="button"
                  onClick={() => show(p.tab)}
                  className={cn("inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-caption", p.done ? "border-line text-ink-soft hover:border-line-strong" : "border-dashed border-line-strong text-ink-muted hover:text-ink")}
                >
                  <Icon name={p.done ? "check" : "circle"} className={cn("size-3.5", p.done ? "text-success" : "text-ink-faint")} />
                  {p.label}
                  <span className="sr-only">{p.done ? "done" : "missing"}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </header>

      <div className="mt-5 grid grid-cols-2 gap-3 @2xl:grid-cols-[1fr_1fr_1.5fr_5rem]">
        <Field label={<span className="inline-flex items-center gap-1.5">Status <StatusDot tone={statusOf(f.status).tone} /></span>}>
          <Select value={f.status} onChange={(e) => set("status", e.target.value)}>
            {EPISODE_STATUSES.map((x) => (
              <option key={x.value} value={x.value}>
                {x.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Planned for">
          <Input type="date" value={f.publishOn ?? ""} onChange={(e) => set("publishOn", e.target.value || null)} />
        </Field>
        <Field label="Series">
          <Select value={f.seriesId} onChange={(e) => set("seriesId", e.target.value)}>
            {series.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Episode">
          <Input type="number" min={0} max={9999} value={f.number} onChange={(e) => set("number", Math.max(0, Math.floor(Number(e.target.value) || 0)))} />
        </Field>
      </div>

      <Tabs label="Episode" className="mt-(--space-section) mb-5" items={[...TABS]} value={tab} onChange={show} />

      {/* Every tab stays in the page, so what's typed or picked in one is there when you come back. */}
      <div role="tabpanel" aria-label="Idea & script" hidden={tab !== "script"} className="grid gap-5 @4xl:grid-cols-[20rem_1fr]">
        <Field label="Main idea">
          <Textarea value={f.mainIdea} onChange={(e) => set("mainIdea", e.target.value)} placeholder="How a chatbot, an automation and an agent differ" maxLength={2000} className="field-sizing-content min-h-24" />
        </Field>
        <Field label="Script">
          <Textarea value={f.script} onChange={(e) => set("script", e.target.value)} placeholder="What you'll say, scene by scene" maxLength={50_000} className="field-sizing-content min-h-80" />
        </Field>
      </div>
      <div role="tabpanel" aria-label="Media" hidden={tab !== "media"}>
        {content}
      </div>
      <div role="tabpanel" aria-label="Posts" hidden={tab !== "posts"}>
        <EpisodePosts
          episodeId={episode.id}
          publishOn={saved.publishOn}
          platforms={f.platforms}
          captions={f.captions}
          dirty={dirty}
          view={publishing}
          drafting={drafting}
          busy={busy}
          onPlatforms={(v) => set("platforms", v)}
          onCaptions={(v) => set("captions", v)}
          onDraft={(k) => void draft(k)}
          onError={setError}
        />
      </div>
    </form>
  );
}
