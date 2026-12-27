"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useState, useSyncExternalStore, type DragEvent, type ReactNode } from "react";
import { Badge, Button, Field, Icon, IconButton, Input, Textarea, cn } from "@/components/ui";
import { Modal } from "@/components/ui/overlay";
import { abBadge } from "@/lib/ab-tests-shared";
import type { EpisodeThumb, EpisodeView, SeriesView } from "@/lib/calendar";
import { CAPTION_PLATFORMS, SERIES_COLORS, captionsDone, dayLabel, missingParts, monthGrid, statusOf, today } from "@/lib/calendar-shared";
import { DesignThumb } from "../designs/design-thumb";
import { Menu, useMenu } from "../deck/menu";

const noSubscribe = () => () => {};

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

async function send(url: string, method: string, body?: unknown): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }).catch(() => null);
  const data = ((await res?.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
  return { ok: Boolean(res?.ok), data };
}

/** Adds an episode at the end of a series (on `day` if given) and opens it. */
function useAddEpisode() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function add(seriesId: string, publishOn?: string) {
    setBusy(true);
    const { ok, data } = await send("/api/episodes", "POST", { seriesId, ...(publishOn ? { publishOn } : {}) });
    setBusy(false);
    const episode = data.episode as EpisodeView | undefined;
    if (ok && episode) router.push(`/calendar/episodes/${episode.id}`);
    else alert((data.error as string) ?? "Couldn't add the episode. Try again.");
  }
  return { add, busy };
}

const epLabel = (e: EpisodeView) => `Ep ${e.number}${e.title ? ` · ${e.title}` : ""}`;

type Thumbs = { thumbs: Record<string, EpisodeThumb>; designImages: Record<string, string> };

/** Episodes in A/B tests, by id: "Test 1 · A" badges (lib/ab-tests testBadges). */
export type TestBadgeMap = Record<string, { test: number; side: "A" | "B"; testId: string }[]>;
const TestBadgeContext = createContext<TestBadgeMap>({});
export function TestBadgesProvider({ value, children }: { value: TestBadgeMap; children: ReactNode }) {
  return <TestBadgeContext.Provider value={value}>{children}</TestBadgeContext.Provider>;
}

/** "Test 1 · A" for each test an episode is in. */
function TestBadges({ id, className }: { id: string; className?: string }) {
  const list = useContext(TestBadgeContext)[id];
  if (!list?.length) return null;
  return (
    <span className={cn("flex flex-wrap gap-1", className)}>
      {list.map((b) => (
        <span key={`${b.test}-${b.side}`} title={`In A/B test ${b.test}, as version ${b.side}`} className="rounded-full bg-accent/20 px-1.5 text-micro font-medium whitespace-nowrap text-accent-strong">
          {abBadge(b.test, b.side)}
        </span>
      ))}
    </span>
  );
}

const SHORT: Record<string, string> = { instagram: "IG", facebook: "FB", threads: "TH", pinterest: "PI", tiktok: "TT", linkedin: "IN", youtube: "YT", youtube_shorts: "YS", snapchat: "SC" };

/** One pill per platform; a click turns it on or off for the episode and saves at once. */
function PlatformToggles({ e }: { e: EpisodeView }) {
  const router = useRouter();
  const [platforms, setPlatforms] = useState(e.platforms);
  const [busy, setBusy] = useState(false);
  async function toggle(key: string, label: string) {
    const on = platforms.includes(key);
    if (on && Object.values(e.captions[key] ?? {}).some((v) => v.trim()) && !confirm(`Take ${label} off Ep ${e.number}? Its text is deleted.`)) return;
    const next = on ? platforms.filter((k) => k !== key) : [...platforms, key];
    const before = platforms;
    setPlatforms(next);
    setBusy(true);
    const { ok, data } = await send(`/api/episodes/${e.id}`, "PATCH", { platforms: next });
    setBusy(false);
    if (!ok) {
      setPlatforms(before);
      return alert((data.error as string) ?? "Couldn't change the platforms. Try again.");
    }
    router.refresh();
  }
  return (
    <span className="grid grid-cols-5 gap-1" aria-label="Posts to">
      {CAPTION_PLATFORMS.map((p) => {
        const on = platforms.includes(p.key);
        return (
          <button
            key={p.key}
            type="button"
            disabled={busy}
            aria-pressed={on}
            title={`${p.label}: ${on ? "on, click to turn off" : "off, click to turn on"}`}
            onClick={() => void toggle(p.key, p.label)}
            className={cn(
              "w-7 rounded-full border py-0.5 text-center font-mono text-micro disabled:opacity-60",
              on ? "border-accent/50 bg-accent-soft text-ink" : "border-dashed border-line text-ink-faint/60 hover:text-ink",
            )}
          >
            {SHORT[p.key] ?? p.key.slice(0, 2).toUpperCase()}
          </button>
        );
      })}
    </span>
  );
}

/** An episode's thumbnail across the full width at its own shape (or filling a square tile), or nothing if it has none. */
function Thumb({ thumb, designImages, square, className }: { thumb?: EpisodeThumb; designImages: Record<string, string>; square?: boolean; className?: string }) {
  if (!thumb) return null;
  if (square) {
    return (
      <span className={cn("flex size-full items-center justify-center overflow-hidden bg-black", className)}>
        {"url" in thumb ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={thumb.url} alt="" loading="lazy" draggable={false} className="size-full object-cover" />
        ) : (
          <DesignThumb doc={thumb.doc} images={designImages} className="max-h-full" />
        )}
      </span>
    );
  }
  return (
    <span className={cn("block w-full overflow-hidden rounded-[4px] bg-black", className)} style={"url" in thumb ? undefined : { aspectRatio: `${thumb.doc.width} / ${thumb.doc.height}` }}>
      {"url" in thumb ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={thumb.url} alt="" loading="lazy" draggable={false} className="block h-auto w-full" />
      ) : (
        <DesignThumb doc={thumb.doc} images={designImages} />
      )}
    </span>
  );
}

/** An amber dot naming what the episode still lacks; nothing when it's complete or published. */
function MissingDot({ e }: { e: EpisodeView }) {
  const missing = missingParts(e);
  if (!missing.length) return null;
  return <span title={`Missing: ${missing.join(", ")}`} aria-label={`Missing: ${missing.join(", ")}`} className="size-1.5 shrink-0 rounded-full bg-warning" />;
}

/** An episode on the calendar: its thumbnail, series colour, number and title; drag it to another day. */
function EpisodeChip({ e, s, onDragStart, thumbs, designImages }: { e: EpisodeView; s: SeriesView; onDragStart: (ev: DragEvent, id: string) => void } & Thumbs) {
  const status = statusOf(e.status);
  return (
    <Link
      href={`/calendar/episodes/${e.id}`}
      draggable
      onDragStart={(ev) => onDragStart(ev, e.id)}
      title={`${s.name} · ${epLabel(e)} · ${status.label}`}
      style={{ borderLeftColor: s.color }}
      className={cn(
        "block space-y-1 rounded-chip border-l-[3px] bg-white/[0.06] p-1 text-micro text-ink-soft hover:bg-white/[0.1] hover:text-ink",
        e.status === "published" && "opacity-60",
      )}
    >
      <Thumb thumb={thumbs[e.id]} designImages={designImages} />
      <span className="flex items-center gap-1 px-0.5">
        <span className="min-w-0 flex-1 truncate">{epLabel(e)}</span>
        <MissingDot e={e} />
      </span>
      <TestBadges id={e.id} className="px-0.5" />
    </Link>
  );
}

/**
 * The month grid: each episode on its publish day, and the ones with no day below it. Drag an
 * episode onto a day (or onto "Not scheduled") to move it; "+" on a day adds an episode there.
 */
export function MonthView({ month, series, thumbs, designImages }: { month: string; series: SeriesView[] } & Thumbs) {
  const router = useRouter();
  const menu = useMenu();
  const { add, busy } = useAddEpisode();
  // Moves shown at once, before the page reloads with them saved.
  const [moved, setMoved] = useState<Record<string, string | null>>({});
  const [over, setOver] = useState<string | null>(null);
  // Today in the browser's own time zone (the server's day may differ); none while rendering on the server.
  const now = useSyncExternalStore(noSubscribe, today, () => null);

  const all = series.flatMap((s) => s.episodes.map((e) => ({ e, s, day: e.id in moved ? moved[e.id] : e.publishOn })));
  const onDay = (day: string) => all.filter((x) => x.day === day);
  const unscheduled = all.filter((x) => !x.day);

  function dragStart(ev: DragEvent, id: string) {
    ev.dataTransfer.setData("text/episode", id);
    ev.dataTransfer.effectAllowed = "move";
  }
  async function drop(ev: DragEvent, day: string | null) {
    ev.preventDefault();
    setOver(null);
    const id = ev.dataTransfer.getData("text/episode");
    if (!id) return;
    setMoved((m) => ({ ...m, [id]: day }));
    const { ok, data } = await send(`/api/episodes/${id}`, "PATCH", { publishOn: day });
    if (!ok) {
      setMoved((m) => {
        const next = { ...m };
        delete next[id];
        return next;
      });
      alert((data.error as string) ?? "Couldn't move the episode. Try again.");
    }
    router.refresh();
  }
  const target = (key: string, day: string | null) => ({
    onDragOver: (ev: DragEvent) => {
      ev.preventDefault();
      setOver(key);
    },
    onDragLeave: () => setOver((o) => (o === key ? null : o)),
    onDrop: (ev: DragEvent) => void drop(ev, day),
  });

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-card border border-line">
        <div className="grid grid-cols-7 border-b border-line bg-white/[0.03]">
          {WEEKDAYS.map((d) => (
            <div key={d} className="px-2 py-1.5 text-micro font-medium text-ink-faint">
              {d}
            </div>
          ))}
        </div>
        {monthGrid(month).map((week) => (
          <div key={week[0].day} className="grid grid-cols-7 border-b border-line last:border-b-0">
            {week.map(({ day, inMonth }) => (
              <div
                key={day}
                {...target(day, day)}
                className={cn(
                  "group/day relative flex min-h-36 min-w-0 flex-col gap-1 border-r border-line p-1 last:border-r-0",
                  !inMonth && "bg-black/20",
                  over === day && "bg-accent-soft",
                )}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={cn(
                      "flex size-6 items-center justify-center rounded-full text-micro tabular-nums",
                      inMonth ? "text-ink-muted" : "text-ink-faint",
                      day === now && "bg-accent font-semibold text-canvas",
                    )}
                  >
                    {Number(day.slice(8))}
                  </span>
                  <IconButton
                    icon="plus"
                    label={`Add an episode on ${dayLabel(day)}`}
                    tip="bottom"
                    variant="ghost"
                    size="sm"
                    busy={busy && menu.open?.key === day}
                    className="opacity-0 group-hover/day:opacity-100 focus-visible:opacity-100"
                    onClick={(ev) => (series.length === 1 ? void add(series[0].id, day) : menu.toggle(day, ev.currentTarget))}
                  />
                </div>
                {onDay(day).map(({ e, s }) => (
                  <EpisodeChip key={e.id} e={e} s={s} onDragStart={dragStart} thumbs={thumbs} designImages={designImages} />
                ))}
              </div>
            ))}
          </div>
        ))}
      </div>

      <section {...target("none", null)} className={cn("rounded-card border border-dashed border-line-strong p-3", over === "none" && "bg-accent-soft")}>
        <h3 className="mb-2 text-caption font-medium text-ink-muted">Not scheduled · {unscheduled.length}</h3>
        {unscheduled.length === 0 ? (
          <p className="text-micro text-ink-faint">Every episode has a day. Drag one here to take it off the calendar.</p>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {unscheduled.map(({ e, s }) => (
              <EpisodeChip key={e.id} e={e} s={s} onDragStart={dragStart} thumbs={thumbs} designImages={designImages} />
            ))}
          </div>
        )}
      </section>

      {menu.open && (
        <Menu
          anchor={menu.open.el}
          dir="down"
          title="Add an episode to"
          onClose={menu.close}
          items={series.map((s) => ({ key: s.id, label: s.name, onSelect: () => void add(s.id, menu.open!.key) }))}
        />
      )}
    </div>
  );
}

/** Each series with its episodes in order: number, title, status and day. */
export function SeriesBoard({ series, thumbs, designImages, missingOnly }: { series: SeriesView[]; missingOnly?: boolean } & Thumbs) {
  const { add, busy } = useAddEpisode();
  const [adding, setAdding] = useState<string | null>(null);
  return (
    <div className="space-y-6">
      {series.map((s) => (
        <section key={s.id} className="@container rounded-card border border-line bg-surface-2/60">
          <header className="flex items-start gap-3 border-b border-line px-4 py-3">
            <span className="mt-1.5 size-3 shrink-0 rounded-full" style={{ background: s.color }} />
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-body font-semibold">{s.name}</h2>
              {s.description && <p className="text-caption text-ink-muted">{s.description}</p>}
            </div>
            <span className="mt-1 text-micro text-ink-faint tabular-nums">
              {missingOnly ? `${s.episodes.length} missing content` : `${s.episodes.filter((e) => e.status === "published").length}/${s.episodes.length} published`}
            </span>
            <SeriesButton series={s} />
            <Button
              size="sm"
              variant="glass"
              icon="plus"
              busy={busy && adding === s.id}
              onClick={() => {
                setAdding(s.id);
                void add(s.id);
              }}
            >
              Episode
            </Button>
          </header>
          {s.episodes.length === 0 ? (
            <p className="px-4 py-4 text-caption text-ink-faint">No episodes yet.</p>
          ) : (
            <ol>
              {s.episodes.map((e) => {
                const status = statusOf(e.status);
                return (
                  <li key={e.id} className="flex items-center border-b border-line last:border-b-0 hover:bg-white/[0.04]">
                    <Link href={`/calendar/episodes/${e.id}`} className="grid min-w-0 flex-1 grid-cols-[3.5rem_6rem_1fr_auto_auto_7rem] @4xl:grid-cols-[3.5rem_10rem_1fr_auto_auto_7rem] items-center gap-3 py-2.5 pl-4">
                      <span className="flex items-center gap-1.5 font-mono text-caption text-ink-faint tabular-nums">
                        Ep {e.number}
                        <MissingDot e={e} />
                      </span>
                      {thumbs[e.id] ? <Thumb thumb={thumbs[e.id]} designImages={designImages} /> : <span className="aspect-video rounded-[4px] border border-dashed border-line" />}
                      <span className="min-w-0">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="truncate text-body text-ink">{e.title || "Untitled episode"}</span>
                          <TestBadges id={e.id} className="shrink-0" />
                        </span>
                        {e.mainIdea && <span className="block truncate text-caption text-ink-faint">{e.mainIdea}</span>}
                      </span>
                      <span className="flex gap-1.5" aria-label="What it has">
                        {(
                          [
                            ["video", "Video", e.has.video],
                            ["image", "Thumbnail", e.has.thumbnail],
                            ["text", "Captions", captionsDone(e)],
                          ] as const
                        ).map(([icon, label, on]) => (
                          <span key={label} title={`${label}: ${on ? "yes" : "not yet"}`}>
                            <Icon name={icon} className={cn("size-3.5", on ? "text-success" : "text-ink-faint/40")} />
                          </span>
                        ))}
                      </span>
                      <Badge dot tone={status.tone}>
                        {status.label}
                      </Badge>
                      <span className="text-right text-caption text-ink-muted">{e.publishOn ? dayLabel(e.publishOn) : "Not scheduled"}</span>
                    </Link>
                    <span className="shrink-0 py-2.5 pr-4 pl-3">
                      <PlatformToggles key={e.platforms.join()} e={e} />
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      ))}
    </div>
  );
}

/**
 * Instagram-profile style: three square tiles a row, newest publish day first (how the feed will
 * look), each the episode's thumbnail and a link to it. Episodes with no day follow on their own.
 */
export function GridView({ series, thumbs, designImages }: { series: SeriesView[] } & Thumbs) {
  const all = series.flatMap((s) => s.episodes.map((e) => ({ e, s })));
  const dated = all.filter((x) => x.e.publishOn).sort((a, b) => b.e.publishOn!.localeCompare(a.e.publishOn!) || b.e.number - a.e.number);
  const undated = all.filter((x) => !x.e.publishOn);
  if (!all.length) return <p className="text-caption text-ink-faint">No episodes yet. Add one from the Series view.</p>;
  const grid = (list: typeof all) => (
    <ul className="grid grid-cols-3 gap-0.5 sm:gap-1">
      {list.map(({ e, s }) => (
        <li key={e.id}>
          <GridTile e={e} s={s} thumb={thumbs[e.id]} designImages={designImages} />
        </li>
      ))}
    </ul>
  );
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {dated.length > 0 && grid(dated)}
      {undated.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-caption font-medium text-ink-muted">Not scheduled · {undated.length}</h3>
          {grid(undated)}
        </section>
      )}
    </div>
  );
}

function GridTile({ e, s, thumb, designImages }: { e: EpisodeView; s: SeriesView; thumb?: EpisodeThumb; designImages: Record<string, string> }) {
  const status = statusOf(e.status);
  const when = e.publishOn ? dayLabel(e.publishOn) : "Not scheduled";
  return (
    <Link
      href={`/calendar/episodes/${e.id}`}
      aria-label={`${s.name} · ${epLabel(e)} · ${when} · ${status.label}`}
      title={`${s.name} · ${epLabel(e)} · ${when} · ${status.label}`}
      className="group relative block aspect-square overflow-hidden bg-surface-2"
    >
      {thumb ? (
        <Thumb thumb={thumb} designImages={designImages} square />
      ) : (
        <span className="flex size-full flex-col items-center justify-center gap-1 p-2 text-center" style={{ background: `${s.color}26` }}>
          <span className="font-mono text-caption text-ink-muted">Ep {e.number}</span>
          {e.title && <span className="line-clamp-2 text-micro text-ink-faint sm:text-caption">{e.title}</span>}
        </span>
      )}
      <span className="absolute top-1.5 left-1.5 size-2 rounded-full ring-1 ring-black/40" style={{ background: s.color }} />
      <TestBadges id={e.id} className="absolute bottom-1.5 left-1.5" />
      {e.has.video && (
        <span className="absolute top-1 right-1 rounded-full bg-black/50 p-1 text-white">
          <Icon name="video" className="size-3 sm:size-3.5" />
        </span>
      )}
      <span className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-1 bg-gradient-to-t from-black/75 to-transparent px-1.5 pt-6 pb-1 text-micro text-white">
        <span className="truncate">{e.publishOn ? dayLabel(e.publishOn) : thumb ? `Ep ${e.number}` : ""}</span>
        <MissingDot e={e} />
      </span>
      <span className="absolute inset-0 hidden flex-col justify-center gap-1 bg-black/60 p-3 text-white group-hover:flex group-focus-visible:flex">
        <span className="line-clamp-3 text-caption font-medium">{epLabel(e)}</span>
        <span className="text-micro text-white/75">{when}</span>
        <span className="text-micro text-white/75">{status.label}</span>
      </span>
    </Link>
  );
}

/** "New series", or with `series` a pencil that edits (or deletes) that series. */
export function SeriesButton({ series }: { series?: SeriesView }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(series?.name ?? "");
  const [description, setDescription] = useState(series?.description ?? "");
  const [color, setColor] = useState<string | undefined>(series?.color);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function show() {
    setName(series?.name ?? "");
    setDescription(series?.description ?? "");
    setColor(series?.color);
    setError(null);
    setOpen(true);
  }
  async function save() {
    setBusy(true);
    setError(null);
    const { ok, data } = series
      ? await send(`/api/series/${series.id}`, "PATCH", { name, description, color })
      : await send("/api/series", "POST", { name, description, ...(color ? { color } : {}) });
    setBusy(false);
    if (!ok) return setError((data.error as string) ?? "Couldn't save. Try again.");
    setOpen(false);
    router.refresh();
  }
  async function remove() {
    if (!series || !confirm(`Delete “${series.name}” and its ${series.episodes.length} episode${series.episodes.length === 1 ? "" : "s"}?`)) return;
    setBusy(true);
    const { ok, data } = await send(`/api/series/${series.id}`, "DELETE");
    setBusy(false);
    if (!ok) return setError((data.error as string) ?? "Couldn't delete. Try again.");
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      {series ? (
        <IconButton icon="edit" label="Edit series" tip="bottom" variant="ghost" size="sm" onClick={show} />
      ) : (
        <IconButton icon="plus" label="New series" variant="primary" size="lg" onClick={show} />
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={series ? "Edit series" : "New series"}
        actions={
          <>
            {series && (
              <Button variant="danger" icon="trash" onClick={remove} disabled={busy} className="mr-auto">
                Delete
              </Button>
            )}
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" busy={busy} disabled={busy || !name.trim()} onClick={save}>
              {series ? "Save" : "Create"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Name">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Agentic AI for Organizations" maxLength={120} autoFocus />
          </Field>
          <Field label="What it's about" hint="Optional">
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="10 episodes on running AI agents in a company" maxLength={2000} />
          </Field>
          <Field label="Colour">
            <div className="flex gap-2">
              {SERIES_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Colour ${c}`}
                  aria-pressed={color === c}
                  onClick={() => setColor(c)}
                  style={{ background: c }}
                  className={cn("size-7 rounded-full ring-offset-2 ring-offset-canvas", color === c && "ring-2 ring-ink")}
                />
              ))}
            </div>
          </Field>
          {error && <p className="text-caption text-danger">{error}</p>}
        </div>
      </Modal>
    </>
  );
}
