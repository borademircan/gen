"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Icon, cn, type IconName } from "@/components/ui";
import { RibbonLogo } from "@/app/landing/ribbon-logo";
import { QUALITY_TIP, useClaudeQuality } from "@/components/claude-quality";
import type { ProjectNode } from "@/lib/folders";
import { CollapseButton } from "../collapse-button";
import { NotificationBell } from "../notifications/notification-bell";
import { firstFew } from "./menu";
import { useCompare } from "../compare/compare-store";
import { formatUsd } from "@/lib/pricing";

const NAV_COOKIE = "gen-nav";

// Which of the menu's groups are folded (Library, Tools), kept in this browser.
const FOLDED_KEY = "gen-nav-folded";
type Group = "library" | "tools";
const subscribeFolded = (on: () => void) => {
  window.addEventListener(FOLDED_KEY, on);
  window.addEventListener("storage", on);
  return () => {
    window.removeEventListener(FOLDED_KEY, on);
    window.removeEventListener("storage", on);
  };
};
function useFolded(): [string, (g: Group) => void] {
  const folded = useSyncExternalStore(subscribeFolded, () => window.localStorage.getItem(FOLDED_KEY) ?? "", () => "");
  const toggle = (g: Group) => {
    const set = new Set(folded.split(",").filter(Boolean));
    if (set.has(g)) set.delete(g);
    else set.add(g);
    window.localStorage.setItem(FOLDED_KEY, [...set].join(","));
    window.dispatchEvent(new Event(FOLDED_KEY));
  };
  return [folded, toggle];
}

/** The other screens: listed here and under "Open" in the gallery's type menu. */
export const PLACES: { href: string; label: string; icon: IconName }[] = [
  { href: "/characters", label: "Characters", icon: "character" },
  { href: "/avatars", label: "Avatars", icon: "avatar" },
  { href: "/studio", label: "Video studio", icon: "studio" },
  { href: "/designs", label: "Designs", icon: "palette" },
  { href: "/calendar", label: "Calendar", icon: "calendar" },
  { href: "/analytics", label: "Analytics", icon: "chart" },
  { href: "/ab-tests", label: "A/B tests", icon: "branch" },
  { href: "/skills", label: "Skills", icon: "wand" },
  { href: "/canvas", label: "Canvas", icon: "canvas" },
  { href: "/apps", label: "Apps", icon: "apps" },
];

/**
 * The menu: the three views, the other screens, projects with their folders (made right here), and spending,
 * settings and your account at the bottom. Collapses to icons on wide screens; a slide-over on phones.
 */
export function DeckSidebar({
  initialCollapsed,
  projects,
  spendToday: initialSpendToday,
  email,
  alerts,
}: {
  initialCollapsed: boolean;
  projects: ProjectNode[];
  spendToday: string;
  email: string;
  alerts: ReactNode;
}) {
  const path = usePathname();
  const compareCount = useCompare().length;
  const spendToday = useSpendToday(initialSpendToday, path);
  const sp = useSearchParams();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [foldedList, toggleFold] = useFolded();
  const folded = (g: Group) => foldedList.split(",").includes(g);
  // A folded group's header; in the icon-only menu there are no headers and every row shows.
  const groupHead = (g: Group, title: string) => (
    <button
      type="button"
      aria-expanded={!folded(g)}
      onClick={() => toggleFold(g)}
      className="flex items-center gap-1 px-2.5 pb-1 text-micro font-medium tracking-wider text-ink-faint uppercase transition-colors hover:text-ink md:group-data-[collapsed=true]:hidden"
    >
      <Icon name={folded(g) ? "chevronRight" : "chevronDown"} className="size-3" />
      {title}
    </button>
  );
  // Rows of a folded group are hidden, except the page you're on (and all of them in the icon-only menu).
  // (The wrapper holds the only display class, since cn doesn't merge "flex" and "hidden".)
  const foldWrap = (g: Group, active: boolean) => (folded(g) && !active ? "hidden flex-col md:group-data-[collapsed=true]:flex" : "flex flex-col");
  const [phoneOpen, setPhoneOpen] = useState(false);
  const home = path === "/";
  const view = home ? (sp.get("view") ?? (sp.get("project") ? "project" : "all")) : null;
  const projectId = home ? sp.get("project") : null;
  const folderId = home ? sp.get("folder") : null;
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(projectId ? [projectId] : []));
  /** The open name box: a new project (parent null) or a new folder in a project. */
  const [creating, setCreating] = useState<{ parent: string | null } | null>(null);
  const [allProjects, setAllProjects] = useState(false);
  const [allFolders, setAllFolders] = useState<Set<string>>(() => new Set());
  const shownProjects = firstFew(projects, allProjects, (p) => p.id === projectId);
  const moreRow = (key: string, more: number, onClick: () => void) => (
    <button key={key} type="button" onClick={onClick} className={cn(row(false), "text-micro text-ink-faint md:group-data-[collapsed=true]:hidden")}>
      <Icon name={more ? "chevronDown" : "chevronUp"} className="size-3.5 shrink-0" />
      <span className="truncate">{more ? `Show ${more} more` : "Show fewer"}</span>
    </button>
  );
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Close the phone menu when you go somewhere.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- follows navigation
    setPhoneOpen(false);
  }, [path, sp]);

  function toggleCollapsed() {
    const next = !collapsed;
    setCollapsed(next);
    document.cookie = `${NAV_COOKIE}=${next ? "collapsed" : "open"}; path=/; max-age=31536000; samesite=lax`;
  }

  function startCreate(parent: string | null) {
    if (collapsed) toggleCollapsed();
    if (parent) setExpanded((s) => new Set(s).add(parent));
    setCreating({ parent });
    setName("");
    setError(null);
  }

  async function create() {
    if (!creating || saving) return;
    if (!name.trim()) return setError("Enter a name first");
    setSaving(true);
    const res = await fetch("/api/folders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, parentId: creating.parent ?? undefined }) });
    const d = (await res.json().catch(() => ({}))) as { folder?: { id: string }; error?: string };
    setSaving(false);
    if (!d.folder) return setError(d.error ?? "Something went wrong");
    const parent = creating.parent;
    setCreating(null);
    router.push(parent ? `/?project=${parent}&folder=${d.folder.id}` : `/?project=${d.folder.id}`);
    router.refresh();
  }

  const nameBox = (
    <div className="px-1 py-1">
      <input
        autoFocus
        value={name}
        maxLength={80}
        aria-label={creating?.parent ? "New folder name" : "New project name"}
        aria-invalid={Boolean(error)}
        placeholder={creating?.parent ? "Folder name" : "Project name"}
        onChange={(e) => {
          setName(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") void create();
          if (e.key === "Escape") setCreating(null);
        }}
        onBlur={() => {
          if (!name.trim()) setCreating(null);
        }}
        className={cn(
          "w-full rounded-control border bg-surface-1 px-2 py-1 text-caption text-ink outline-none placeholder:text-ink-faint",
          error ? "border-danger" : "border-line-strong focus:border-brand-mist",
        )}
      />
      {error && (
        <p role="alert" className="px-0.5 pt-1 text-micro text-danger">
          {error}
        </p>
      )}
    </div>
  );

  const [quality, setQuality] = useClaudeQuality();
  const row = (active: boolean) =>
    cn(
      "group/row flex w-full items-center gap-2.5 rounded-control px-2.5 py-1.5 text-caption whitespace-nowrap transition-colors",
      active ? "bg-white/[0.08] text-ink" : "text-ink-muted hover:bg-white/[0.05] hover:text-ink",
      "md:group-data-[collapsed=true]:justify-center md:group-data-[collapsed=true]:px-0",
    );
  const label = "truncate md:group-data-[collapsed=true]:sr-only";

  const viewLink = (href: string, key: string, icon: IconName, text: string) => (
    <Link key={key} href={href} aria-current={view === key ? "page" : undefined} data-tip={collapsed ? text : undefined} data-tip-pos="end" className={row(view === key)}>
      <Icon name={icon} className="size-4 shrink-0" />
      <span className={label}>{text}</span>
    </Link>
  );

  const menu = (
    <aside
      data-collapsed={collapsed}
      className={cn(
        "group flex h-full flex-col gap-4 overflow-y-auto border-r border-line bg-surface-1/90 py-4 backdrop-blur-xl [scrollbar-width:none]",
        collapsed ? "w-60 px-3 md:w-[60px] md:px-2" : "w-60 px-3",
      )}
    >
      <div className={cn("flex items-center gap-2", collapsed ? "justify-between md:flex-col md:justify-start" : "justify-between")}>
        <Link href="/" aria-label="Gen home" className="flex items-center gap-2 px-1">
          <RibbonLogo className="size-7 shrink-0" />
          <span className="text-title leading-none font-semibold tracking-tight text-ink md:group-data-[collapsed=true]:hidden">Gen</span>
        </Link>
        <span className={cn("flex items-center gap-0.5", collapsed && "md:flex-col")}>
          <NotificationBell />
          <span className="hidden md:block">
            <CollapseButton open={!collapsed} side="left" label="menu" onClick={toggleCollapsed} />
          </span>
          <button type="button" aria-label="Close menu" onClick={() => setPhoneOpen(false)} className="flex size-8 items-center justify-center rounded-full text-ink-muted hover:bg-white/8 md:hidden">
            <Icon name="x" className="size-4" />
          </button>
        </span>
      </div>

      <nav aria-label="Views" className="flex flex-col gap-0.5">
        {groupHead("library", "Library")}
        {(
          [
            ["/", "all", "grid", "All work"],
            ["/?view=private", "private", "lock", "Private"],
            ["/?view=uploads", "uploads", "upload", "Uploads"],
          ] as const
        ).map(([href, key, icon, text]) => (
          <div key={key} className={foldWrap("library", view === key)}>
            {viewLink(href, key, icon, text)}
          </div>
        ))}
        <div className={foldWrap("library", path.startsWith("/compare"))}>
          <Link
            href="/compare"
            aria-current={path.startsWith("/compare") ? "page" : undefined}
            data-tip={collapsed ? `Compare (${compareCount})` : undefined}
            data-tip-pos="end"
            className={row(path.startsWith("/compare"))}
          >
            <Icon name="layers" className="size-4 shrink-0" />
            <span className={label}>Compare</span>
            {compareCount > 0 && (
              <span className="ml-auto font-mono text-micro tabular-nums text-ink-faint md:group-data-[collapsed=true]:hidden">{compareCount}</span>
            )}
          </Link>
        </div>
      </nav>

      <nav aria-label="Open" className="flex flex-col gap-0.5">
        {groupHead("tools", "Tools")}
        {PLACES.map((p) => {
          const active = path === p.href || path.startsWith(`${p.href}/`);
          return (
            <div key={p.href} className={foldWrap("tools", active)}>
              <Link href={p.href} aria-current={active ? "page" : undefined} data-tip={collapsed ? p.label : undefined} data-tip-pos="end" className={row(active)}>
                <Icon name={p.icon} className="size-4 shrink-0" />
                <span className={label}>{p.label}</span>
              </Link>
            </div>
          );
        })}
      </nav>

      <div className="flex flex-col gap-0.5">
        <div className="flex items-center justify-between px-2.5 pb-1 md:group-data-[collapsed=true]:justify-center md:group-data-[collapsed=true]:px-0">
          <p className="text-micro font-medium tracking-wider text-ink-faint uppercase md:group-data-[collapsed=true]:hidden">Projects</p>
          <button
            type="button"
            aria-label="New project"
            data-tip="New project"
            data-tip-pos="end"
            onClick={() => startCreate(null)}
            className="flex size-6 items-center justify-center rounded-chip text-ink-muted hover:bg-white/[0.07] hover:text-ink"
          >
            <Icon name="plus" className="size-3.5" />
          </button>
        </div>
        {creating?.parent === null && nameBox}
        {projects.length === 0 && !creating && <p className="px-2.5 text-micro text-ink-faint md:group-data-[collapsed=true]:hidden">Group work into projects and folders.</p>}
        {shownProjects.shown.map((p) => {
          const open = expanded.has(p.id);
          const folders = firstFew(p.folders, allFolders.has(p.id), (f) => f.id === folderId);
          const active = projectId === p.id && !folderId;
          return (
            <div key={p.id}>
              <div className={cn(row(active), "pr-1")}>
                <button
                  type="button"
                  aria-label={open ? `Collapse ${p.name}` : `Expand ${p.name}`}
                  aria-expanded={open}
                  onClick={() =>
                    setExpanded((s) => {
                      const n = new Set(s);
                      if (n.has(p.id)) n.delete(p.id);
                      else n.add(p.id);
                      return n;
                    })
                  }
                  className="flex size-4 shrink-0 items-center justify-center md:group-data-[collapsed=true]:hidden"
                >
                  <Icon name={open ? "chevronDown" : "chevronRight"} className="size-3" />
                </button>
                <Link
                  href={`/?project=${p.id}`}
                  aria-current={active ? "page" : undefined}
                  data-tip={collapsed ? p.name : undefined}
                  data-tip-pos="end"
                  className="flex min-w-0 flex-1 items-center gap-2.5 md:group-data-[collapsed=true]:flex-none"
                >
                  <Icon name="project" className="size-4 shrink-0" />
                  <span className={label}>{p.name}</span>
                </Link>
                <button
                  type="button"
                  aria-label={`New folder in ${p.name}`}
                  data-tip="New folder"
                  data-tip-pos="end"
                  onClick={() => startCreate(p.id)}
                  className="flex size-5 shrink-0 items-center justify-center rounded-chip text-ink-faint opacity-0 group-hover/row:opacity-100 hover:bg-white/[0.08] hover:text-ink focus-visible:opacity-100 md:group-data-[collapsed=true]:hidden"
                >
                  <Icon name="plus" className="size-3" />
                </button>
                <span className="min-w-4 text-right font-mono text-micro text-ink-faint tabular-nums md:group-data-[collapsed=true]:hidden">{p.items}</span>
              </div>
              {open && (
                <div className="ml-[22px] flex flex-col gap-0.5 border-l border-line pl-1.5 md:group-data-[collapsed=true]:hidden">
                  {folders.shown.map((f) => (
                    <Link key={f.id} href={`/?project=${p.id}&folder=${f.id}`} aria-current={folderId === f.id ? "page" : undefined} className={row(folderId === f.id)}>
                      <Icon name="board" className="size-3.5 shrink-0" />
                      <span className="min-w-0 flex-1 truncate">{f.name}</span>
                      <span className="font-mono text-micro text-ink-faint tabular-nums">{f.items}</span>
                    </Link>
                  ))}
                  {folders.long &&
                    moreRow(`f:${p.id}`, folders.more, () =>
                      setAllFolders((s) => {
                        const n = new Set(s);
                        if (folders.more) n.add(p.id);
                        else n.delete(p.id);
                        return n;
                      }),
                    )}
                  {creating?.parent === p.id && nameBox}
                </div>
              )}
            </div>
          );
        })}
        {shownProjects.long && moreRow("p", shownProjects.more, () => setAllProjects(Boolean(shownProjects.more)))}
      </div>

      {alerts}

      <div className="mt-auto flex flex-col gap-0.5 border-t border-line pt-3">
        <button
          type="button"
          onClick={() => setQuality(quality === "fast" ? "best" : "fast")}
          data-tip={QUALITY_TIP[quality]}
          data-tip-pos="end"
          aria-label={`Claude: ${quality === "fast" ? "Fast" : "Best"}`}
          aria-pressed={quality === "best"}
          className={row(false)}
        >
          <Icon name={quality === "best" ? "sparkles" : "run"} className="size-4 shrink-0" />
          <span className={cn(label, "flex-1 text-left")}>Claude</span>
          <span className="font-mono text-micro text-ink-faint md:group-data-[collapsed=true]:hidden">{quality === "fast" ? "Fast" : "Best"}</span>
        </button>
        <Link
          href="/spend"
          data-tip={collapsed ? `Spending · ${spendToday} today` : undefined}
          data-tip-pos="end"
          aria-current={path.startsWith("/spend") ? "page" : undefined}
          className={row(path.startsWith("/spend"))}
        >
          <Icon name="spend" className="size-4 shrink-0" />
          <span className={cn(label, "flex-1")}>Spending</span>
          <span className="font-mono text-micro text-ink-faint tabular-nums md:group-data-[collapsed=true]:hidden" title="Spent today">
            {spendToday}
          </span>
        </Link>
        <Link href="/keys" data-tip={collapsed ? "Settings" : undefined} data-tip-pos="end" aria-current={path.startsWith("/keys") ? "page" : undefined} className={row(path.startsWith("/keys"))}>
          <Icon name="settings" className="size-4 shrink-0" />
          <span className={label}>Settings</span>
        </Link>
        <div className="mt-1 flex items-center gap-2 px-1.5 md:group-data-[collapsed=true]:flex-col md:group-data-[collapsed=true]:px-0">
          <span aria-hidden="true" title={email} className="bg-flare flex size-7 shrink-0 items-center justify-center rounded-full text-micro font-semibold text-canvas uppercase">
            {email.slice(0, 1)}
          </span>
          <span className="min-w-0 flex-1 md:group-data-[collapsed=true]:hidden">
            <span className="block text-caption text-ink-soft">Your account</span>
            <span className="block truncate text-micro text-ink-faint" title={email}>
              {email}
            </span>
          </span>
          <form action="/auth/logout" method="post">
            <button type="submit" aria-label="Sign out" data-tip="Sign out" data-tip-pos="end" className="flex size-7 items-center justify-center rounded-full text-ink-muted hover:bg-white/8 hover:text-ink">
              <Icon name="logout" className="size-3.5" />
            </button>
          </form>
        </div>
      </div>
    </aside>
  );

  return (
    <>
      <button
        type="button"
        aria-label="Open menu"
        onClick={() => setPhoneOpen(true)}
        className="fixed top-2.5 left-2.5 z-40 flex size-9 items-center justify-center rounded-control border border-line bg-surface-2/90 text-ink backdrop-blur md:hidden"
      >
        <Icon name="list" className="size-4" />
      </button>
      {!phoneOpen && (
        <span className="fixed top-2.5 left-[52px] z-40 md:hidden">
          <NotificationBell boxed />
        </span>
      )}
      <div className="sticky top-0 hidden h-screen shrink-0 md:block">{menu}</div>
      {phoneOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div aria-hidden="true" className="absolute inset-0 bg-black/60" onClick={() => setPhoneOpen(false)} />
          <div className="absolute inset-y-0 left-0">{menu}</div>
        </div>
      )}
    </>
  );
}

/**
 * Today's spend. The layout works it out once, on the first load, and keeps it while you move between
 * pages, so it's fetched again on each page change, when the window comes back into focus, after the
 * assistant changes something, and every minute.
 */
function useSpendToday(initial: string, path: string): string {
  const [value, setValue] = useState(initial);
  useEffect(() => {
    let live = true;
    const load = () =>
      fetch("/api/spend", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { todayMicros?: number } | null) => {
          if (live && typeof d?.todayMicros === "number") setValue(formatUsd(d.todayMicros));
        })
        .catch(() => {});
    void load();
    const onVisible = () => document.visibilityState === "visible" && void load();
    const timer = setInterval(() => document.visibilityState === "visible" && void load(), 60_000);
    window.addEventListener("focus", load);
    window.addEventListener("gen:changed", load);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("focus", load);
      window.removeEventListener("gen:changed", load);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [path]);
  return value;
}
