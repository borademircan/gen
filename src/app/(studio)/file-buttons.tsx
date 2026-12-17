"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { IconButton, cn } from "@/components/ui";
import type { EpisodeChoice } from "@/lib/calendar";
import type { FiledKind, ProjectNode } from "@/lib/folders";
import { Menu, firstFew, moreItem, useMenu, type MenuItem } from "./deck/menu";

/** Your episodes for "Add to episode", and the ones this item is already in. */
export type EpisodeFiling = { choices: EpisodeChoice[]; in: string[] };

/**
 * "Add to project", "Add to folder" and (with `episodes`) "Add to episode" for a gallery tile. Each
 * opens a list with a tick on what it is already in; picking a row puts it in, or takes it out.
 */
export function FileButtons({
  kind,
  id,
  projects,
  filed,
  episodes,
  className,
}: {
  kind: FiledKind;
  id: string;
  projects: ProjectNode[];
  filed: string[];
  episodes?: EpisodeFiling;
  className?: string;
}) {
  const router = useRouter();
  const menu = useMenu();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [allProjects, setAllProjects] = useState(false);
  const [allFolders, setAllFolders] = useState<Set<string>>(() => new Set());
  const inside = new Set(filed);
  const inEpisodes = new Set(episodes?.in ?? []);
  const [allEpisodes, setAllEpisodes] = useState<Set<string>>(() => new Set());

  async function toggle(folderId: string) {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/folders/${folderId}/filed`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind, id, on: !inside.has(folderId) }),
    }).catch(() => null);
    setBusy(false);
    if (res?.ok) return router.refresh();
    const body = (await res?.json().catch(() => ({}))) as { error?: string } | undefined;
    setError(body?.error ?? "Couldn't change that. Try again.");
  }

  async function toggleEpisode(episodeId: string) {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/episodes/${episodeId}/items`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind, id, on: !inEpisodes.has(episodeId) }),
    }).catch(() => null);
    setBusy(false);
    if (res?.ok) return router.refresh();
    const body = (await res?.json().catch(() => ({}))) as { error?: string } | undefined;
    setError(body?.error ?? "Couldn't change that. Try again.");
  }

  const seriesOf = [...new Map((episodes?.choices ?? []).map((c) => [c.seriesId, c.seriesName])).entries()];
  const episodeItems: MenuItem[] = seriesOf.length
    ? seriesOf.flatMap(([seriesId, seriesName]) => {
        const list = firstFew(
          episodes!.choices.filter((c) => c.seriesId === seriesId),
          allEpisodes.has(seriesId),
          (c) => inEpisodes.has(c.id),
        );
        const setAll = (all: boolean) =>
          setAllEpisodes((s) => {
            const n = new Set(s);
            if (all) n.add(seriesId);
            else n.delete(seriesId);
            return n;
          });
        return [
          { heading: seriesName },
          ...list.shown.map((c) => ({ key: c.id, label: c.label, active: inEpisodes.has(c.id), onSelect: () => void toggleEpisode(c.id) })),
          ...(list.long ? [moreItem(`e:${seriesId}`, list.more, setAll)] : []),
        ];
      })
    : [{ heading: "No episodes yet. Add them on the Calendar page." }];

  const row = (f: { id: string; name: string }): MenuItem => ({ key: f.id, label: f.name, active: inside.has(f.id), onSelect: () => void toggle(f.id) });
  const shownProjects = firstFew(projects, allProjects);
  const projectItems: MenuItem[] = projects.length
    ? [...shownProjects.shown.map(row), ...(shownProjects.long ? [moreItem("p", shownProjects.more, setAllProjects)] : [])]
    : [{ heading: "No projects yet. Make one in the sidebar." }];
  const withFolders = projects.filter((p) => p.folders.length);
  const folderItems: MenuItem[] = withFolders.length
    ? withFolders.flatMap((p) => {
        const f = firstFew(p.folders, allFolders.has(p.id));
        const setAll = (all: boolean) =>
          setAllFolders((s) => {
            const n = new Set(s);
            if (all) n.add(p.id);
            else n.delete(p.id);
            return n;
          });
        return [{ heading: p.name }, ...f.shown.map(row), ...(f.long ? [moreItem(`f:${p.id}`, f.more, setAll)] : [])];
      })
    : [{ heading: "No folders yet. Make one inside a project in the sidebar." }];

  return (
    <div className={cn("flex flex-col items-end gap-1", className)}>
      <div className="flex gap-1">
        <IconButton icon="project" label="Add to project" tip="bottom" variant="glass" size="sm" busy={busy} disabled={busy} onClick={(e) => menu.toggle("project", e.currentTarget)} />
        <IconButton icon="folder" label="Add to folder" tip="bottom" variant="glass" size="sm" busy={busy} disabled={busy} onClick={(e) => menu.toggle("folder", e.currentTarget)} />
        {episodes && (
          <IconButton icon="calendar" label="Add to episode" tip="bottom" variant="glass" size="sm" busy={busy} disabled={busy} onClick={(e) => menu.toggle("episode", e.currentTarget)} />
        )}
      </div>
      {error && <p className="rounded-control bg-surface-2 px-2 py-1 text-caption text-danger">{error}</p>}
      {menu.open?.key === "project" && <Menu anchor={menu.open.el} dir="down" title="Add to project" onClose={menu.close} items={projectItems} />}
      {menu.open?.key === "episode" && <Menu anchor={menu.open.el} dir="down" title="Add to episode" onClose={menu.close} items={episodeItems} />}
      {menu.open?.key === "folder" && <Menu anchor={menu.open.el} dir="down" title="Add to folder" onClose={menu.close} items={folderItems} />}
    </div>
  );
}
