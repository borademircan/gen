"use client";

import Link, { useLinkStatus } from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { ChatPanelContext, ChatToggle } from "@/components/chat-toggle";
import { Button, Icon, IconButton, IconLink, Spinner, cn, type IconName } from "@/components/ui";
import type { FiledKind } from "@/lib/folders";
import type { GenerationView } from "@/lib/generations";
import { useAssistant } from "../assistant";
import { DeleteTileButton } from "../delete-tile-button";
import { CompareButton } from "../compare/compare-button";
import { compareEntries, type CompareEntry } from "../compare/compare-store";
import { DesignThumb } from "../designs/design-thumb";
import { FileButtons, type EpisodeFiling } from "../file-buttons";
import { PrivateToggle } from "../private-toggle";
import { StudioCover } from "../studio/studio-cover";
import { AssetPreview, PendingState } from "../generation-card";
import { useGenerationStreams } from "../use-generation-streams";
import { ChatBox } from "./chat-box";
import { Menu, firstFew, moreItem, useMenu, type MenuItem } from "./menu";
import { SideColumn, SideResizer, useSideWidth, useWide, type Note } from "./side-column";
import type { DeckData, DeckWork } from "./types";
import { useChatPresence } from "../use-chat-presence";

const TYPES: { value: string | null; label: string; icon: IconName; kind: string | null }[] = [
  { value: null, label: "Everything", icon: "grid", kind: null },
  { value: "image", label: "Images", icon: "image", kind: "image" },
  { value: "video", label: "Videos", icon: "video", kind: "video" },
  { value: "render", label: "Rendered videos", icon: "render", kind: "video" },
  { value: "lipsync", label: "Talking clips", icon: "talk", kind: "lipsync" },
  { value: "voice", label: "Voice", icon: "voice", kind: "tts" },
  { value: "music", label: "Music", icon: "music", kind: "tts" },
  { value: "design", label: "Designs", icon: "palette", kind: "design" },
  { value: "studio", label: "Studio projects", icon: "studio", kind: "studio" },
  { value: "three", label: "3D pages", icon: "model", kind: "three" },
  { value: "page", label: "Pages", icon: "browser", kind: "page" },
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


/** The home screen: filter bar, gallery, the chat box, and the assistant's column. */
export function Deck({ data }: { data: DeckData }) {
  const router = useRouter();
  const sp = useSearchParams();
  const streams = useGenerationStreams(data.items);
  const menu = useMenu();
  const a = useAssistant(true);
  const panel = useContext(ChatPanelContext)!;
  useChatPresence(a.session?.id, panel.open);
  const sideWidth = useSideWidth(196);
  const wide = useWide();
  const [notes, setNotes] = useState<Note[]>([]);
  const [searching, setSearching] = useState(Boolean(data.filters.q));
  const [q, setQ] = useState(data.filters.q ?? "");
  const noteId = useRef(0);
  // Tiles deleted on this page: hidden at once (items made this session would otherwise linger).
  const [gone, setGone] = useState<Set<string>>(() => new Set());
  // Tiles made private or not on this page, by their new state: hidden at once where they no longer belong.
  const [moved, setMoved] = useState<Map<string, boolean>>(() => new Map());
  // The make box opens from the Generate button; closed, it keeps what was typed.
  const [composing, setComposing] = useState(false);
  const composer = useRef<HTMLDivElement>(null);
  function openComposer() {
    setComposing(true);
    requestAnimationFrame(() => composer.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus());
  }

  const { view, filters } = data;
  const inPrivate = view.kind === "private";
  const here = (key: string) => !gone.has(key) && (moved.get(key) ?? inPrivate) === inPrivate;
  const onMoved = (key: string) => (isPrivate: boolean) => setMoved((m) => new Map(m).set(key, isPrivate));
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

  const modelChoices = data.modelNames.filter((m) => !type.kind || m.kind === type.kind);
  const [allModels, setAllModels] = useState(false);
  const models = firstFew(modelChoices, allModels, (m) => m.id === filters.model);
  const typeItems: MenuItem[] = [
    ...TYPES.map((t) => ({
      key: t.value ?? "all",
      label: t.label,
      icon: <Icon name={t.icon} className="size-4 text-brand-mist" />,
      active: t.value === filters.type,
      onSelect: () => go({ type: t.value, model: null }),
    })),
  ];
  const filterItems: MenuItem[] = [
    ...(modelChoices.length > 1
      ? [
          { heading: "Model" },
          { key: "m:any", label: "Any model", active: !filters.model, onSelect: () => go({ model: null }) },
          ...models.shown.map((m) => ({ key: `m:${m.id}`, label: m.name, note: String(m.items), active: filters.model === m.id, onSelect: () => go({ model: m.id }) })),
          ...(models.long ? [moreItem("m", models.more, setAllModels)] : []),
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
  const empty = view.kind === "uploads" ? data.uploads.length === 0 : streams.items.length === 0 && data.works.length === 0;
  const morePages = new URLSearchParams(sp.toString());
  morePages.set("pages", String((Number(sp.get("pages")) || 1) + 1));

  const side = <SideColumn a={a} notes={notes} onNote={onNote} onClose={panel.toggle} />;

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
          {view.kind === "project" && (
            <IconLink
              href={`/api/folders/${view.folderId ?? view.projectId}/download`}
              download
              icon="download"
              label={`Download all of “${viewName}” (library items, in its folders)`}
              tip="bottom"
              variant="ghost"
              size="sm"
            />
          )}
          <ChatToggle variant="ghost" size="sm" busy={a.busy} />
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
            <Masonry>
              {data.uploads.filter((u) => here(`upload:${u.id}`)).map((u) => (
                <div key={u.id} className="group relative overflow-hidden rounded-card border border-line bg-surface-2">
                  <Link href={`/edit/${u.id}`} title="Open in the editor" className="block">
                    <AssetPreview asset={u} alt="Upload" />
                  </Link>
                  {u.mine && (
                    <TileCorner>
                      <PrivateToggle kind="upload" id={u.id} isPrivate={false} variant="glass" size="sm" onMoved={onMoved(`upload:${u.id}`)} />
                    </TileCorner>
                  )}
                </div>
              ))}
            </Masonry>
          ) : (
            <>
              <Masonry>
                {mixByDate(streams.items, data.works)
                  .filter((it) => here(tileKey(it)))
                  .map((it) => {
                    const key = tileKey(it);
                    const toggle = <PrivateToggle kind={"assets" in it ? "generation" : it.kind} id={it.id} isPrivate={inPrivate} variant="glass" size="sm" onMoved={onMoved(key)} />;
                    // Webpages and 3D pages can be deleted from here (not filed); boards, characters and avatars only from their own pages.
                    if (!("assets" in it) && (it.kind === "page" || it.kind === "three")) {
                      const page = it.kind === "page";
                      const remove =
                        it.status !== "pending" ? (
                          <DeleteTileButton
                            url={page ? `/api/pages/${it.id}?versions=all` : `/api/three/${it.id}`}
                            label={page ? "Delete this webpage" : "Delete this 3D page"}
                            question={
                              page
                                ? `Delete “${it.name}”${(it.versions ?? 1) > 1 ? ` and all ${it.versions} of its versions` : ""}?`
                                : `Delete “${it.name}”? Videos and pictures made from it stay in the library.`
                            }
                            onDone={() => setGone((g) => new Set(g).add(key))}
                          />
                        ) : null;
                      return (
                        <WorkTile
                          key={key}
                          w={it}
                          images={data.designImages}
                          actions={
                            <TileCorner>
                              {toggle}
                              {remove}
                            </TileCorner>
                          }
                        />
                      );
                    }
                    // Only library items, designs and Studio videos can be filed from here.
                    if (!("assets" in it) && it.kind !== "design" && it.kind !== "studio")
                      return <WorkTile key={key} w={it} images={data.designImages} actions={<TileCorner>{toggle}</TileCorner>} />;
                    const actions = (
                      <TileActions
                        kind={"assets" in it ? "generation" : it.kind}
                        id={it.id}
                        name={"assets" in it ? null : it.name}
                        deletable={!("assets" in it) || it.status === "succeeded" || it.status === "failed"}
                        downloadable={"assets" in it && it.status === "succeeded" && it.assets.length > 0}
                        compare={"assets" in it && it.status === "succeeded" ? compareEntries(it.assets, it.prompt || it.modelName, it.id) : []}
                        projects={data.projects}
                        filed={data.filed[key] ?? []}
                        episodes={{ choices: data.episodeChoices, in: data.inEpisodes[key] ?? [] }}
                        toggle={toggle}
                        onDeleted={() => setGone((g) => new Set(g).add(key))}
                      />
                    );
                    return "assets" in it ? <Tile key={key} g={it} actions={actions} /> : <WorkTile key={key} w={it} images={data.designImages} actions={actions} />;
                  })}
              </Masonry>
              {data.more && (
                <div className="flex justify-center py-4">
                  <Link href={`/?${morePages}`} scroll={false} className="flex items-center gap-2 rounded-control border border-line px-3 py-1.5 text-caption text-ink-muted hover:bg-white/[0.05] hover:text-ink">
                    Show more
                    <MorePending />
                  </Link>
                </div>
              )}
            </>
          )}
        </div>

        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center px-2 pb-3">
          {!composing && (
            <Button variant="primary" size="lg" icon="sparkles" onClick={openComposer} className="pointer-events-auto shadow-float">
              Generate
            </Button>
          )}
          <div
            ref={composer}
            className={cn("pointer-events-auto relative w-full max-w-[520px] flex-col items-center", composing ? "flex" : "hidden")}
            onKeyDown={(e) => {
              // Only from the box itself: its menus are drawn elsewhere and close on their own Escape.
              if (e.key === "Escape" && composer.current?.contains(e.target as Node)) setComposing(false);
            }}
          >
            <IconButton icon="chevronDown" label="Hide (Esc)" tip="top" variant="glass" size="sm" onClick={() => setComposing(false)} className="mb-1.5 self-end" />
            <ChatBox
              data={data}
              onCreated={(g) => void onCreated(g)}
              onNote={onNote}
              saveTo={saveTo}
            />
          </div>
        </div>
      </div>

      {panel.open && wide && (
        <aside style={{ width: sideWidth }} className="relative hidden shrink-0 border-l border-line bg-surface-1/60 lg:block">
          <SideResizer width={sideWidth} />
          {side}
        </aside>
      )}
      {panel.open && !wide && (
        <div className="fixed inset-0 z-50">
          <div aria-hidden="true" className="absolute inset-0 bg-black/50" onClick={panel.toggle} />
          <div className="absolute inset-y-0 right-0 flex w-[min(320px,88vw)] flex-col border-l border-line bg-surface-1">
            <div className="min-h-0 flex-1">{side}</div>
          </div>
        </div>
      )}

      {menu.open?.key === "type" && <Menu anchor={menu.open.el} dir="down" title="Show" onClose={menu.close} items={typeItems} />}
      {menu.open?.key === "filters" && <Menu anchor={menu.open.el} dir="down" title="Filters" onClose={menu.close} items={filterItems} />}
    </div>
  );
}

// Columns follow the grid's own width, so a wider chat column means fewer, larger tiles:
// 3 when each can be at least COL_MIN wide, then 2, then 1. Phones keep 2.
const COL_MIN = 280;
const GAP = 8;
const columnsFor = (w: number) =>
  window.innerWidth < 768 ? 2 : Math.max(1, Math.min(3, Math.floor((w + GAP) / (COL_MIN + GAP))));

/**
 * Tiles of any height in columns, reading left to right: 1 2 3, then 4 5 6 under them.
 * CSS columns would fill the first column top to bottom before starting the next.
 */
function Masonry({ children }: { children: ReactNode[] }) {
  const [n, setN] = useState(3);
  const measure = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const ro = new ResizeObserver(() => setN(columnsFor(el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={measure} className="flex items-start gap-2">
      {Array.from({ length: n }, (_, c) => (
        <div key={c} className="flex min-w-0 flex-1 flex-col gap-2">
          {children.filter((_, i) => i % n === c)}
        </div>
      ))}
    </div>
  );
}

function Tile({ g, actions }: { g: GenerationView; actions: ReactNode }) {
  const first = g.assets[0];
  const audio = first?.type === "audio";
  return (
    <div className="group relative overflow-hidden rounded-card border border-line bg-surface-2/80 transition-colors hover:border-line-strong">
      <Link href={`/library/${g.id}`} title={g.prompt || g.modelName} className="block">
        {!first ? (
          <div className={cn("flex items-center justify-center bg-surface-1 bg-dots", g.kind === "video" || g.kind === "lipsync" ? "aspect-video" : "aspect-square")}>
            <PendingState g={g} />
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
        <span className="pointer-events-none absolute top-1.5 left-1.5 rounded-chip bg-black/60 px-1.5 py-0.5 font-mono text-micro text-white">{g.assets.length}</span>
      )}
      {actions}
      {!audio && first && (
        <p className="pointer-events-none absolute inset-x-0 bottom-0 line-clamp-2 bg-gradient-to-t from-black/80 to-transparent px-2 pt-6 pb-1.5 text-micro text-white opacity-0 transition-opacity group-hover:opacity-100">
          {g.prompt || g.modelName}
        </p>
      )}
    </div>
  );
}

/** Library items and designs/Studio videos in one list, newest first (each list is already newest first). */
function mixByDate(items: GenerationView[], works: DeckWork[]): (GenerationView | DeckWork)[] {
  const out: (GenerationView | DeckWork)[] = [];
  let i = 0;
  let j = 0;
  while (i < items.length || j < works.length) {
    if (j >= works.length || (i < items.length && items[i].createdAt >= works[j].updatedAt)) out.push(items[i++]);
    else out.push(works[j++]);
  }
  return out;
}

const RATIO: Record<string, string> = { "16:9": "16 / 9", "9:16": "9 / 16", "1:1": "1 / 1", "4:5": "4 / 5" };

const WORK: Record<DeckWork["kind"], { path: string; label: string; icon: IconName }> = {
  design: { path: "/designs", label: "Design", icon: "palette" },
  studio: { path: "/studio", label: "Studio video", icon: "studio" },
  three: { path: "/3d", label: "3D page", icon: "model" },
  page: { path: "/pages", label: "Webpage", icon: "browser" },
  board: { path: "/canvas", label: "Board", icon: "canvas" },
  character: { path: "/characters", label: "Character", icon: "character" },
  avatar: { path: "/avatars", label: "Avatar", icon: "avatar" },
  upload: { path: "/edit", label: "Upload", icon: "image" },
};

/** Your own work as a gallery tile; designs and Studio videos are shaped like what they make. */
function WorkTile({ w, images, actions }: { w: DeckWork; images: Record<string, string>; actions: ReactNode }) {
  const { path, label, icon } = WORK[w.kind];
  return (
    <div className="group relative overflow-hidden rounded-card border border-line bg-surface-2/80 transition-colors hover:border-line-strong">
      <Link href={`${path}/${w.id}`} title={w.name} className="block">
        {w.kind === "design" ? (
          <div className="bg-dots p-2" style={{ aspectRatio: `${w.doc.width} / ${w.doc.height}` }}>
            <DesignThumb doc={w.doc} images={images} className="rounded-control" />
          </div>
        ) : w.kind === "page" && w.thumb ? (
          // eslint-disable-next-line @next/next/no-img-element -- a stored still of the page
          <img src={w.thumb} alt="" loading="lazy" className="block aspect-video w-full object-cover object-top" />
        ) : w.kind === "upload" || ((w.kind === "character" || w.kind === "avatar") && w.picture) ? (
          <AssetPreview asset={w.picture!} alt={w.name} />
        ) : w.kind !== "studio" ? (
          <div className="flex aspect-video flex-col items-center justify-center gap-1.5 bg-surface-1 bg-dots text-micro text-ink-muted">
            <Icon name={icon} className="size-7 text-brand-mist" />
            {w.kind === "board" ? `${w.nodes} node${w.nodes === 1 ? "" : "s"}` : !("status" in w) ? label : w.status === "pending" ? "Claude is writing it…" : w.status === "failed" ? "Failed" : w.kind === "three" ? "Interactive 3D page" : label}
          </div>
        ) : (
          <div className="relative flex items-center justify-center bg-surface-1 bg-dots text-ink-muted" style={{ aspectRatio: RATIO[w.ratio] ?? "16 / 9" }}>
            {w.cover ? <StudioCover cover={w.cover} /> : <Icon name="studio" className="size-7" />}
          </div>
        )}
      </Link>
      <span className="pointer-events-none absolute top-1.5 left-1.5 flex size-6 items-center justify-center rounded-full bg-black/60 text-white" title={label}>
        <Icon name={icon} className="size-3.5" />
      </span>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-2 pt-6 pb-1.5 text-micro text-white">
        <p className="flex items-center gap-1.5">
          <span className="truncate">{w.name}</span>
          {w.kind === "page" && (w.versions ?? 1) > 1 && <span className="shrink-0 rounded-full bg-white/20 px-1.5 font-medium" title={`${w.versions} versions; this is the newest`}>v{w.versions}</span>}
        </p>
        {w.kind === "page" && w.thumb && w.status === "pending" && <p className="text-white/70">Writing version {w.versions}…</p>}
        {w.kind === "studio" && (
          <p className="text-white/70">
            {w.scenes} scene{w.scenes === 1 ? "" : "s"} · <span className="font-mono tabular-nums">{w.length}</span>
          </p>
        )}
      </div>
      {actions}
    </div>
  );
}

const tileKey = (it: GenerationView | DeckWork) => ("assets" in it ? `generation:${it.id}` : `${it.kind}:${it.id}`);

const DELETE: Record<FiledKind, { url: string; label: string; question: (name: string | null) => string }> = {
  generation: { url: "/api/generations/", label: "Delete", question: () => "Delete it and its files for good?" },
  design: { url: "/api/designs/", label: "Delete this design", question: (n) => `Delete “${n?.trim() || "Untitled design"}”? Its exported PNGs stay in the library.` },
  studio: { url: "/api/studio/", label: "Delete this video", question: (n) => `Delete “${n?.trim() || "Untitled video"}”? Its renders stay in the library.` },
};

/** A tile's buttons, top right, shown on hover or keyboard focus. */
function TileCorner({ children }: { children: ReactNode }) {
  return <div className="absolute top-1.5 right-1.5 flex items-start gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">{children}</div>;
}

/** A tile's Add to compare, Download, Add to project, Add to folder, Move to private and Delete. */
function TileActions({
  kind,
  id,
  name,
  deletable,
  downloadable,
  compare,
  projects,
  filed,
  episodes,
  toggle,
  onDeleted,
}: {
  kind: FiledKind;
  id: string;
  name: string | null;
  deletable: boolean;
  downloadable: boolean;
  /** Images and videos it can add to the compare list. */
  compare: CompareEntry[];
  projects: DeckData["projects"];
  filed: string[];
  episodes: EpisodeFiling;
  toggle: ReactNode;
  onDeleted: () => void;
}) {
  const d = DELETE[kind];
  return (
    <TileCorner>
      <CompareButton entries={compare} />
      {downloadable && (
        <IconLink href={`/api/generations/${id}/download`} download icon="download" label="Download" tip="bottom" variant="glass" size="sm" />
      )}
      <FileButtons kind={kind} id={id} projects={projects} filed={filed} episodes={episodes} />
      {toggle}
      {deletable && <DeleteTileButton url={`${d.url}${id}`} label={d.label} question={d.question(name)} onDone={onDeleted} />}
    </TileCorner>
  );
}

/** A spinner in the Show more button while the next page loads. */
function MorePending() {
  const { pending } = useLinkStatus();
  return pending ? <Spinner className="size-3.5" /> : null;
}
