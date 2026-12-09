"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import { Icon, cn, type IconName } from "@/components/ui";
import type { GenerationView } from "@/lib/generations";
import { AssistantMessages, useAssistant } from "../assistant-panel";
import { AssetPreview, PendingState } from "../generation-card";
import { useGenerationStreams } from "../use-generation-streams";
import { ChatBox, type ChatSummary } from "./chat-box";
import { Menu, useMenu, type MenuItem } from "./menu";
import type { DeckData } from "./types";

const TYPES: { value: string | null; label: string; icon: IconName; kind: string | null }[] = [
  { value: null, label: "Everything", icon: "grid", kind: null },
  { value: "image", label: "Images", icon: "image", kind: "image" },
  { value: "video", label: "Videos", icon: "video", kind: "video" },
  { value: "lipsync", label: "Talking clips", icon: "talk", kind: "lipsync" },
  { value: "voice", label: "Voice", icon: "voice", kind: "tts" },
  { value: "music", label: "Music", icon: "music", kind: "tts" },
];
const OPEN: { href: string; label: string; icon: IconName }[] = [
  { href: "/characters", label: "Characters", icon: "character" },
  { href: "/avatars", label: "Avatars", icon: "avatar" },
  { href: "/studio", label: "Video studio", icon: "studio" },
  { href: "/canvas", label: "Canvas", icon: "canvas" },
  { href: "/apps", label: "Apps", icon: "apps" },
];
const STATUS = [
  { value: null, label: "Any status" },
  { value: "succeeded", label: "Done" },
  { value: "failed", label: "Failed" },
];
const RANGES = [
  { value: null, label: "Any time" },
  { value: "today", label: "Today" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
];

type Note = { id: number; text: string; icon: IconName };

/** The home screen: filter bar, gallery, the chat box, and the details and assistant column. */
export function Deck({ data }: { data: DeckData }) {
  const router = useRouter();
  const sp = useSearchParams();
  const streams = useGenerationStreams(data.items);
  const menu = useMenu();
  const [assistant, setAssistant] = useState(false);
  const a = useAssistant(true);
  const [sideOpen, setSideOpen] = useState(true);
  const [phoneSide, setPhoneSide] = useState(false);
  const [cardOpen, setCardOpen] = useState(true);
  const [summary, setSummary] = useState<ChatSummary | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [searching, setSearching] = useState(Boolean(data.filters.q));
  const [q, setQ] = useState(data.filters.q ?? "");
  const noteId = useRef(0);

  const { view, filters } = data;
  const project = view.kind === "project" ? data.projects.find((p) => p.id === view.projectId) : undefined;
  const folder = view.kind === "project" && view.folderId ? project?.folders.find((f) => f.id === view.folderId) : undefined;
  const viewName =
    view.kind === "private" ? "Private" : view.kind === "uploads" ? "Uploads" : view.kind === "project" ? [project?.name ?? "Project", folder?.name].filter(Boolean).join(" › ") : "All work";
  const saveTo = view.kind === "project" ? viewName : view.kind === "private" ? "Private" : null;
  const type = TYPES.find((t) => t.value === filters.type) ?? TYPES[0];
  const filtersOn = [filters.model, filters.status, filters.range].filter(Boolean).length;

  /** The same view with some filters changed (null removes one). Paging starts over. */
  function go(patch: Record<string, string | null>) {
    const p = new URLSearchParams(sp.toString());
    p.delete("pages");
    for (const [k, v] of Object.entries(patch)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    const s = p.toString();
    router.push(s ? `/?${s}` : "/", { scroll: false });
  }

  const onNote = useCallback((text: string, icon: IconName) => {
    noteId.current += 1;
    const id = noteId.current;
    setNotes((n) => [{ id, text, icon }, ...n].slice(0, 6));
  }, []);

  const { add } = streams;
  const onCreated = useCallback(
    async (g: GenerationView) => {
      add(g);
      // New work lands where you are looking.
      if (view.kind === "project") {
        await fetch(`/api/folders/${view.folderId ?? view.projectId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ generationId: g.id }) });
        router.refresh();
      } else if (view.kind === "private") {
        await fetch("/api/generations/private", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [g.id], private: true }) });
      }
    },
    [add, view, router],
  );

  function ask(text: string) {
    setSideOpen(true);
    if (window.innerWidth < 1024) setPhoneSide(true);
    void a.send(text);
  }

  const modelChoices = data.modelNames.filter((m) => !type.kind || m.kind === type.kind);
  const typeItems: MenuItem[] = [
    ...TYPES.map((t) => ({
      key: t.value ?? "all",
      label: t.label,
      icon: <Icon name={t.icon} className="size-4 text-brand-mist" />,
      active: t.value === filters.type,
      onSelect: () => go({ type: t.value, model: null }),
    })),
    { heading: "Open" },
    ...OPEN.map((o) => ({ key: o.href, label: o.label, icon: <Icon name={o.icon} className="size-4 text-ink-muted" />, onSelect: () => router.push(o.href) })),
  ];
  const filterItems: MenuItem[] = [
    ...(modelChoices.length > 1
      ? [
          { heading: "Model" },
          { key: "m:any", label: "Any model", active: !filters.model, onSelect: () => go({ model: null }) },
          ...modelChoices.map((m) => ({ key: `m:${m.id}`, label: m.name, active: filters.model === m.id, onSelect: () => go({ model: m.id }) })),
        ]
      : []),
    { heading: "Status" },
    ...STATUS.map((s) => ({ key: `s:${s.value}`, label: s.label, active: filters.status === s.value, onSelect: () => go({ status: s.value }) })),
    { heading: "When" },
    ...RANGES.map((r) => ({ key: `r:${r.value}`, label: r.label, active: filters.range === r.value, onSelect: () => go({ range: r.value }) })),
    ...(filtersOn
      ? [{ heading: "" }, { key: "clear", label: "Clear filters", icon: <Icon name="x" className="size-3.5" />, onSelect: () => go({ model: null, status: null, range: null }) }]
      : []),
  ];

  const barBtn = "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-control px-2 text-caption text-ink-muted transition-colors hover:bg-white/[0.06] hover:text-ink";
  const empty = view.kind === "uploads" ? data.uploads.length === 0 : streams.items.length === 0;
  const morePages = new URLSearchParams(sp.toString());
  morePages.set("pages", String((Number(sp.get("pages")) || 1) + 1));

  const side = (
    <div className="flex h-full min-h-0 flex-col gap-2 p-2">
      {!assistant && summary && (
        <section aria-label="Details" className="rounded-card border border-line bg-surface-2/80 p-2.5 text-caption">
          <div className="flex items-center gap-1.5">
            <Icon name={summary.icon} className="size-3.5 text-brand-mist" />
            <h2 className="flex-1 font-medium text-ink">{summary.name}</h2>
            <button
              type="button"
              aria-label={cardOpen ? "Hide details" : "Show details"}
              title={cardOpen ? "Hide details" : "Show details"}
              onClick={() => setCardOpen((o) => !o)}
              className="flex size-5 items-center justify-center rounded-chip text-ink-muted hover:bg-surface-3 hover:text-ink"
            >
              <Icon name={cardOpen ? "minus" : "plus"} className="size-3" />
            </button>
          </div>
          {cardOpen && (
            <>
              <p className="mt-1.5 text-micro leading-relaxed text-ink-muted">{summary.desc}</p>
              {summary.rows.length > 0 && (
                <dl className="mt-2 space-y-0.5 text-micro">
                  {summary.rows.map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-2">
                      <dt className="text-ink-faint">{k}</dt>
                      <dd className="truncate text-right text-ink-soft">{v}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {summary.price && <p className="mt-2 font-mono text-micro text-ink">{summary.price}</p>}
              <p className="mt-2 border-t border-line pt-1.5 text-micro text-ink-faint">{summary.tip}</p>
            </>
          )}
        </section>
      )}
      {notes.length > 0 && (
        <ul aria-label="Activity" className="space-y-1 px-0.5">
          {notes.map((n) => (
            <li key={n.id} className="flex items-start gap-1.5 text-micro text-ink-muted">
              <Icon name={n.icon} className="mt-px size-3 shrink-0 text-ink-faint" />
              <span className="min-w-0">{n.text}</span>
            </li>
          ))}
        </ul>
      )}
      <section aria-label="Assistant" className="relative flex min-h-0 flex-1 flex-col">
        <div className="flex items-center gap-1.5 px-0.5 pb-1 text-micro text-ink-faint">
          <Icon name="sparkles" className="size-3" />
          <span className="flex-1">Assistant</span>
          {a.session && (
            <button type="button" title="New chat" aria-label="New chat" onClick={() => a.setSession(null)} className="flex size-5 items-center justify-center rounded-chip hover:bg-surface-3 hover:text-ink">
              <Icon name="plus" className="size-3" />
            </button>
          )}
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-0.5 pb-4 text-caption [mask-image:linear-gradient(to_bottom,transparent,#000_12px,#000_calc(100%-16px),transparent)] [scrollbar-width:thin]">
          <AssistantMessages
            a={a}
            end={a.setBottom}
            empty={
              <p className="pt-2 text-micro leading-relaxed text-ink-faint">
                Turn on the assistant (<Icon name="sparkles" className="inline size-3" />) in the chat box to plan work, compare prices or start jobs by asking.
              </p>
            }
          />
        </div>
      </section>
    </div>
  );

  return (
    <div className="flex h-dvh min-w-0 flex-1">
      <div className="relative flex min-w-0 flex-1 flex-col">
        {/* One line: where you are, what kind, filters, search. */}
        <div className="flex h-12 shrink-0 items-center gap-1 border-b border-line pr-2 pl-14 md:pl-4">
          <h1 className="min-w-0 truncate text-body font-medium text-ink" title={viewName}>
            {viewName}
          </h1>
          <span className="flex-1" />
          {view.kind !== "uploads" && (
            <>
              <button
                type="button"
                aria-haspopup="listbox"
                aria-label={`Type: ${type.label}`}
                data-tip="What to show"
                data-tip-pos="bottom"
                onClick={(e) => menu.toggle("type", e.currentTarget)}
                className={barBtn}
              >
                <Icon name={type.icon} className="size-4" />
                <span className="hidden sm:inline">{type.label}</span>
                <Icon name="chevronDown" className="size-3" />
              </button>
              <button
                type="button"
                aria-haspopup="listbox"
                aria-label="Filters"
                data-tip="Filters"
                data-tip-pos="bottom"
                onClick={(e) => menu.toggle("filters", e.currentTarget)}
                className={cn(barBtn, filtersOn > 0 && "text-brand-mist")}
              >
                <Icon name="filter" className="size-4" />
                <span className="hidden sm:inline">{filtersOn ? `${filtersOn} on` : "Filters"}</span>
                <Icon name="chevronDown" className="size-3" />
              </button>
              {searching ? (
                <input
                  autoFocus
                  type="search"
                  aria-label="Search prompts"
                  placeholder="Search prompts"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") go({ q: q.trim() || null });
                    if (e.key === "Escape") {
                      setQ("");
                      setSearching(false);
                      if (filters.q) go({ q: null });
                    }
                  }}
                  onBlur={() => {
                    if (!q.trim()) {
                      setSearching(false);
                      if (filters.q) go({ q: null });
                    }
                  }}
                  className="h-8 w-36 rounded-control border border-line-strong bg-surface-1 px-2 text-caption text-ink outline-none placeholder:text-ink-faint focus:border-brand-mist sm:w-52"
                />
              ) : (
                <button type="button" aria-label="Search" data-tip="Search" data-tip-pos="bottom" onClick={() => setSearching(true)} className={barBtn}>
                  <Icon name="search" className="size-4" />
                </button>
              )}
            </>
          )}
          <button
            type="button"
            aria-label={sideOpen ? "Hide side column" : "Show side column"}
            data-tip={sideOpen ? "Hide details and assistant" : "Show details and assistant"}
            data-tip-pos="end"
            onClick={() => setSideOpen((o) => !o)}
            className={cn(barBtn, "hidden lg:inline-flex")}
          >
            <Icon name="layers" className="size-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 pt-2 pb-64 [mask-image:linear-gradient(to_bottom,#000_calc(100%-200px),transparent_calc(100%-60px))] md:px-3">
          {empty ? (
            <div className="flex flex-col items-center gap-2 pt-24 text-center text-caption text-ink-muted">
              <Icon name="sparkles" className="size-6 text-brand-mist" />
              {view.kind === "uploads"
                ? "No uploads yet. Attach a file in the chat box."
                : filters.q || filtersOn || filters.type
                  ? "Nothing matches these filters."
                  : "Nothing here yet. Make something below."}
            </div>
          ) : view.kind === "uploads" ? (
            <ul className="columns-2 gap-2 md:columns-3">
              {data.uploads.map((u) => (
                <li key={u.id} className="mb-2 break-inside-avoid overflow-hidden rounded-card border border-line bg-surface-2">
                  <Link href={`/edit/${u.id}`} title="Open in the editor" className="block">
                    <AssetPreview asset={u} alt="Upload" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <>
              <ul className="columns-2 gap-2 md:columns-3">
                {streams.items.map((g) => (
                  <Tile key={g.id} g={g} />
                ))}
              </ul>
              {data.more && (
                <div className="flex justify-center py-4">
                  <Link href={`/?${morePages}`} scroll={false} className="rounded-control border border-line px-3 py-1.5 text-caption text-ink-muted hover:bg-white/[0.05] hover:text-ink">
                    Show more
                  </Link>
                </div>
              )}
            </>
          )}
        </div>

        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center px-2 pb-3">
          <div className="pointer-events-auto flex w-full max-w-[520px] justify-center">
            <ChatBox
              data={data}
              assistant={assistant}
              setAssistant={setAssistant}
              onAsk={ask}
              askBusy={a.busy}
              onCreated={(g) => void onCreated(g)}
              onNote={onNote}
              onSummary={setSummary}
              saveTo={saveTo}
            />
          </div>
        </div>

        {/* Narrow screens, or the column hidden: a button opens it. */}
        <button
          type="button"
          aria-label="Details and assistant"
          data-tip="Details and assistant"
          data-tip-pos="end"
          onClick={() => {
            setSideOpen(true);
            if (window.innerWidth < 1024) setPhoneSide(true);
          }}
          className={cn(
            "absolute top-14 right-2 flex size-9 items-center justify-center rounded-full border border-line bg-surface-2/90 text-brand-mist shadow-float backdrop-blur",
            sideOpen && "lg:hidden",
          )}
        >
          <Icon name="sparkles" className="size-4" />
          {a.busy && <span className="absolute top-1 right-1 size-2 animate-pulse rounded-full bg-brand-mist" />}
        </button>
      </div>

      {sideOpen && <aside className="hidden w-[196px] shrink-0 border-l border-line bg-surface-1/60 lg:block">{side}</aside>}
      {phoneSide && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div aria-hidden="true" className="absolute inset-0 bg-black/50" onClick={() => setPhoneSide(false)} />
          <div className="absolute inset-y-0 right-0 flex w-[min(320px,88vw)] flex-col border-l border-line bg-surface-1">
            <div className="flex justify-end p-1.5">
              <button type="button" aria-label="Close" onClick={() => setPhoneSide(false)} className="flex size-8 items-center justify-center rounded-full text-ink-muted hover:bg-white/8">
                <Icon name="x" className="size-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1">{side}</div>
          </div>
        </div>
      )}

      {menu.open?.key === "type" && <Menu anchor={menu.open.el} dir="down" title="Show" onClose={menu.close} items={typeItems} />}
      {menu.open?.key === "filters" && <Menu anchor={menu.open.el} dir="down" title="Filters" onClose={menu.close} items={filterItems} />}
    </div>
  );
}

function Tile({ g }: { g: GenerationView }) {
  const first = g.assets[0];
  const audio = first?.type === "audio";
  return (
    <li className="group relative mb-2 break-inside-avoid overflow-hidden rounded-card border border-line bg-surface-2/80 transition-colors hover:border-line-strong">
      <Link href={`/library/${g.id}`} title={g.prompt || g.modelName} className="block">
        {!first ? (
          <div className={cn("flex items-center justify-center bg-surface-1 bg-dots", g.kind === "video" || g.kind === "lipsync" ? "aspect-video" : "aspect-square")}>
            <PendingState status={g.status} kind={g.kind} />
          </div>
        ) : audio ? (
          <div className="flex items-start gap-2 p-3">
            <Icon name={/suno/i.test(g.modelName) ? "music" : "voice"} className="mt-0.5 size-4 shrink-0 text-brand-mist" />
            <p className="line-clamp-3 text-caption text-ink-soft">{g.prompt || g.modelName}</p>
          </div>
        ) : (
          <AssetPreview asset={first} alt={g.prompt} text={g.inputs.outputText} />
        )}
      </Link>
      {audio && <audio src={first.url} controls preload="none" className="h-8 w-full px-2 pb-2" />}
      {g.assets.length > 1 && !audio && (
        <span className="pointer-events-none absolute top-1.5 right-1.5 rounded-chip bg-black/60 px-1.5 py-0.5 font-mono text-micro text-white">{g.assets.length}</span>
      )}
      {!audio && first && (
        <p className="pointer-events-none absolute inset-x-0 bottom-0 line-clamp-2 bg-gradient-to-t from-black/80 to-transparent px-2 pt-6 pb-1.5 text-micro text-white opacity-0 transition-opacity group-hover:opacity-100">
          {g.prompt || g.modelName}
        </p>
      )}
    </li>
  );
}
