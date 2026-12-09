import Link from "next/link";
import { asc, count, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireUser } from "@/lib/auth";
import { listFolders } from "@/lib/folders";
import { listGenerations, type GenerationView, type LibraryFilters } from "@/lib/generations";
import { listUploadedImages } from "@/lib/uploads";
import { Card, EmptyState, Field, Icon, IconButton, IconLink, Input, PageHeader, Select, cn, iconButtonClass } from "@/components/ui";
import { RefreshWhenDone } from "../refresh-when-done";
import { ConfirmDeleteButton } from "../confirm-delete-button";
import { createFolderAction } from "./actions";
import { LibraryGrid } from "./library-grid";
import { UploadsGrid } from "./uploads-grid";

const RANGES: Record<string, { label: string; days: number | null }> = {
  all: { label: "Any time", days: null },
  today: { label: "Today", days: 0 },
  "7d": { label: "Last 7 days", days: 7 },
  "30d": { label: "Last 30 days", days: 30 },
};

const PAGE = 120;
const MAX_PAGES = 10;

function one(v: string | string[] | undefined) {
  return typeof v === "string" && v ? v : undefined;
}

export default async function LibraryPage({ searchParams }: PageProps<"/library">) {
  const user = await requireUser();
  const sp = await searchParams;
  // Your private library: items you moved out of the shared one. Only you see them.
  const priv = one(sp.private) === "1";
  // Images people uploaded (they aren't results, so they only show here).
  const uploadsView = one(sp.uploads) === "1";
  const kind = one(sp.kind);
  const model = one(sp.model);
  const status = one(sp.status);
  const folder = one(sp.folder);
  const range = one(sp.range) ?? "all";
  const error = one(sp.error);
  const q = one(sp.q)?.trim().slice(0, 200);
  // "Load more" asks for one more page of PAGE items each time (up to MAX_PAGES).
  const pages = Math.min(MAX_PAGES, Math.max(1, Math.floor(Number(one(sp.pages)) || 1)));

  const filters: LibraryFilters = {};
  if (q) filters.q = q;
  if (kind === "image" || kind === "video" || kind === "lipsync") filters.kind = kind;
  if (model) filters.modelId = model;
  if (status === "succeeded" || status === "failed") filters.status = status;
  if (folder) filters.folderId = folder;
  if (priv) filters.privateTo = user.id;
  const days = RANGES[range]?.days;
  if (days !== null && days !== undefined) {
    const from = new Date();
    from.setUTCHours(0, 0, 0, 0);
    from.setUTCDate(from.getUTCDate() - days);
    filters.from = from;
  }

  const [{ items, more }, folders, models, [{ failed }], uploads] = await Promise.all([
    uploadsView ? Promise.resolve({ items: [], more: false }) : loadPages(filters, pages),
    listFolders(),
    db().select({ id: schema.models.id, name: schema.models.name }).from(schema.models).orderBy(asc(schema.models.sortOrder)),
    db().select({ failed: count() }).from(schema.generations).where(eq(schema.generations.status, "failed")),
    uploadsView ? listUploadedImages(120) : Promise.resolve([]),
  ]);
  const activeFolder = folders.find((f) => f.id === folder);
  const moreHref = () => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (typeof v === "string" && v && k !== "pages") next.set(k, v);
    next.set("pages", String(pages + 1));
    return `/library?${next}`;
  };

  const listTitle = priv ? "Private (only you see these)" : activeFolder ? `Folder: ${activeFolder.name}` : "Library";
  const folderLink = (active: boolean) =>
    cn(
      "flex items-center gap-2.5 rounded-control px-3 py-2 text-body transition-colors duration-(--dur-fast)",
      active ? "bg-white/[0.08] text-ink shadow-card" : "text-ink-muted hover:bg-white/[0.05] hover:text-ink",
    );

  return (
    <div>
      <PageHeader icon="assets"
        title={uploadsView ? "Uploads" : listTitle}
        eyebrow={uploadsView || priv || activeFolder ? "Library" : undefined}
        description={
          uploadsView ? (
            <>
              <span className="font-mono tabular-nums">{uploads.length}</span> {uploads.length === 1 ? "image" : "images"}
              {uploads.length === 120 ? " (showing the newest 120)" : ""}
            </>
          ) : (
            <>
              <span className="font-mono tabular-nums">
                {items.length}
                {more ? "+" : ""}
              </span>{" "}
              {items.length === 1 ? "item" : "items"}
              {q ? ` matching “${q}”` : ""}
            </>
          )
        }
        actions={
          uploadsView ? undefined : (
            <>
              {failed > 0 && (
                // Every failed item in the Library, not just the ones the filters show.
                <ConfirmDeleteButton
                  url="/api/generations?status=failed"
                  name="failed items"
                  label={`Clean up failed (${failed})`}
                  question={`Delete all ${failed} failed ${failed === 1 ? "item" : "items"} for good?`}
                />
              )}
              {activeFolder && (
                <ConfirmDeleteButton
                  url={`/api/folders/${activeFolder.id}`}
                  name={activeFolder.name}
                  question="Delete folder? Its items stay in the Library."
                  leaveTo="/library"
                />
              )}
            </>
          )
        }
      />

      <div className="grid gap-(--space-section) md:grid-cols-[14rem_1fr]">
        <aside className="space-y-4">
          <Card surface="sunken" className="space-y-3 p-3">
            <h2 className="px-3 pt-1 text-micro font-medium tracking-wider text-ink-faint uppercase">Folders</h2>
            <ul className="space-y-0.5">
              <li>
                <Link href="/library" className={folderLink(!folder && !priv && !uploadsView)}>
                  <Icon name="library" className="size-4" />
                  Everything
                </Link>
              </li>
              <li>
                <Link href="/library?private=1" className={folderLink(priv)} title="Only you can see these">
                  <Icon name="lock" className="size-4 shrink-0" />
                  Private
                </Link>
              </li>
              <li>
                <Link href="/library?uploads=1" className={folderLink(uploadsView)} title="Images you uploaded">
                  <Icon name="upload" className="size-4" />
                  Uploads
                </Link>
              </li>
              {folders.map((f) => (
                <li key={f.id}>
                  <Link href={`/library?folder=${f.id}`} className={cn(folderLink(f.id === folder), "justify-between")}>
                    <span className="truncate">{f.name}</span>
                    <span className="font-mono text-caption tabular-nums text-ink-faint">{f.items}</span>
                  </Link>
                </li>
              ))}
            </ul>
            <form action={createFolderAction} className="flex items-center gap-2 border-t border-line pt-3">
              <Input name="name" required maxLength={80} placeholder="New folder" aria-label="New folder name" className="min-w-0 flex-1" />
              <IconButton type="submit" icon="plus" label="Add" size="sm" variant="primary" tip="end" />
            </form>
            {error && (
              <p role="alert" className="px-1 text-caption text-danger">
                {error}
              </p>
            )}
          </Card>
        </aside>

        {uploadsView ? (
          <div className="min-w-0 space-y-4">
            {uploads.length === 0 && <EmptyState icon="upload" title="No uploaded images yet." />}
            <UploadsGrid images={uploads} />
          </div>
        ) : (
          <div className="min-w-0 space-y-5">
            <Card surface="glass" className="p-4">
              <form className="flex flex-wrap items-end gap-3" action="/library">
                {folder && <input type="hidden" name="folder" value={folder} />}
                {priv && <input type="hidden" name="private" value="1" />}
                <Field label="Search" className="w-full sm:w-64">
                  <Input icon="search" name="q" type="search" defaultValue={q ?? ""} maxLength={200} placeholder="Words in the prompt or model" />
                </Field>
                <Field label="Type">
                  <Select name="kind" defaultValue={kind ?? ""}>
                    <option value="">All</option>
                    <option value="image">Images</option>
                    <option value="video">Videos</option>
                    <option value="lipsync">Talking clips</option>
                  </Select>
                </Field>
                <Field label="Model">
                  <Select name="model" defaultValue={model ?? ""}>
                    <option value="">All</option>
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Status">
                  <Select name="status" defaultValue={status ?? ""}>
                    <option value="">Any</option>
                    <option value="succeeded">Succeeded</option>
                    <option value="failed">Failed</option>
                  </Select>
                </Field>
                <Field label="When">
                  <Select name="range" defaultValue={range}>
                    {Object.entries(RANGES).map(([k, r]) => (
                      <option key={k} value={k}>
                        {r.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <div className="flex items-center gap-1.5 pb-0.5">
                  <IconButton type="submit" icon="filter" label="Filter" variant="primary" />
                  <IconLink
                    href={priv ? `/library?private=1${folder ? `&folder=${folder}` : ""}` : folder ? `/library?folder=${folder}` : "/library"}
                    icon="x"
                    label="Clear"
                    variant="ghost"
                  />
                </div>
              </form>
            </Card>

            {items.length === 0 && <EmptyState icon="search" title="Nothing matches these filters." />}
            <RefreshWhenDone ids={items.filter((g) => g.status !== "succeeded" && g.status !== "failed").map((g) => g.id)} />
            <LibraryGrid items={items} privateView={priv} />
            {more &&
              (pages < MAX_PAGES ? (
                <div className="flex justify-center pt-2">
                  <Link href={moreHref()} scroll={false} aria-label="Load more" data-tip="Load more" className={iconButtonClass({ size: "lg" })}>
                    <Icon name="chevronDown" className="size-5" />
                  </Link>
                </div>
              ) : (
                <p className="text-center text-caption text-ink-muted">Showing the newest {PAGE * MAX_PAGES}. Use the search or filters to find older items.</p>
              ))}
          </div>
        )}
      </div>
    </div>
  );
}


/** The first `pages` pages of matches, and whether there are more after them. */
async function loadPages(filters: LibraryFilters, pages: number): Promise<{ items: GenerationView[]; more: boolean }> {
  const items: GenerationView[] = [];
  for (let i = 0; i < pages; i++) {
    // One extra row tells whether another page exists.
    const batch = await listGenerations({ ...filters, offset: i * PAGE, limit: PAGE + 1 });
    items.push(...batch.slice(0, PAGE));
    if (batch.length <= PAGE) return { items, more: false };
  }
  return { items, more: true };
}
