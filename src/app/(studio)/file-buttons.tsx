"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { IconButton, cn } from "@/components/ui";
import type { FiledKind, ProjectNode } from "@/lib/folders";
import { Menu, useMenu, type MenuItem } from "./deck/menu";

/**
 * "Add to project" and "Add to folder" for a design or Studio video tile. Each opens a list with a
 * tick on what it is already in; picking a row puts it in, or takes it out if it was ticked.
 */
export function FileButtons({ kind, id, projects, filed, className }: { kind: FiledKind; id: string; projects: ProjectNode[]; filed: string[]; className?: string }) {
  const router = useRouter();
  const menu = useMenu();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inside = new Set(filed);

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

  const row = (f: { id: string; name: string }): MenuItem => ({ key: f.id, label: f.name, active: inside.has(f.id), onSelect: () => void toggle(f.id) });
  const projectItems: MenuItem[] = projects.length ? projects.map(row) : [{ heading: "No projects yet. Make one in the sidebar." }];
  const folderItems: MenuItem[] = projects.some((p) => p.folders.length)
    ? projects.filter((p) => p.folders.length).flatMap((p) => [{ heading: p.name }, ...p.folders.map(row)])
    : [{ heading: "No folders yet. Make one inside a project in the sidebar." }];

  return (
    <div className={cn("flex flex-col items-end gap-1", className)}>
      <div className="flex gap-1">
        <IconButton icon="project" label="Add to project" tip="bottom" variant="glass" size="sm" busy={busy} disabled={busy} onClick={(e) => menu.toggle("project", e.currentTarget)} />
        <IconButton icon="folder" label="Add to folder" tip="bottom" variant="glass" size="sm" busy={busy} disabled={busy} onClick={(e) => menu.toggle("folder", e.currentTarget)} />
      </div>
      {error && <p className="rounded-control bg-surface-2 px-2 py-1 text-caption text-danger">{error}</p>}
      {menu.open?.key === "project" && <Menu anchor={menu.open.el} dir="down" title="Add to project" onClose={menu.close} items={projectItems} />}
      {menu.open?.key === "folder" && <Menu anchor={menu.open.el} dir="down" title="Add to folder" onClose={menu.close} items={folderItems} />}
    </div>
  );
}
