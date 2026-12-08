import Link from "next/link";
import { asc, count, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireUser } from "@/lib/auth";
import { listFolders } from "@/lib/folders";
import { listGenerations, type GenerationView, type LibraryFilters } from "@/lib/generations";
import { listUploadedImages } from "@/lib/uploads";
import { RefreshWhenDone } from "../refresh-when-done";
import { ConfirmDeleteButton } from "../confirm-delete-button";
import { createFolderAction } from "./actions";
import { LibraryGrid } from "./library-grid";
import { UploadsGrid } from "./uploads-grid";

const field = "rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white";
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

  return (
    <div className="grid gap-6 md:grid-cols-[13rem_1fr]">
      <aside className="space-y-3">
        <h2 className="text-sm font-medium text-white/70">Folders</h2>
        <ul className="space-y-1 text-sm">
          <li>
            <Link href="/library" className={`block rounded px-2 py-1 ${!folder && !priv && !uploadsView ? "bg-white/15" : "hover:bg-white/10"}`}>
              Everything
            </Link>
          </li>
          <li>
            <Link href="/library?private=1" className={`block rounded px-2 py-1 ${priv ? "bg-white/15" : "hover:bg-white/10"}`} title="Only you can see these">
              Private
            </Link>
          </li>
          <li>
            <Link href="/library?uploads=1" className={`block rounded px-2 py-1 ${uploadsView ? "bg-white/15" : "hover:bg-white/10"}`} title="Images you uploaded">
              Uploads
            </Link>
          </li>
          {folders.map((f) => (
            <li key={f.id}>
              <Link href={`/library?folder=${f.id}`} className={`flex justify-between rounded px-2 py-1 ${f.id === folder ? "bg-white/15" : "hover:bg-white/10"}`}>
                <span className="truncate">{f.name}</span>
                <span className="text-white/40">{f.items}</span>
              </Link>
            </li>
          ))}
        </ul>
        <form action={createFolderAction} className="flex gap-2">
          <input name="name" required maxLength={80} placeholder="New folder" aria-label="New folder name" className={`${field} min-w-0 flex-1`} />
          <button className="rounded-md border border-white/15 px-2 text-sm hover:bg-white/10">Add</button>
        </form>
        {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
      </aside>

      {uploadsView ? (
        <div className="space-y-4">
          <h2 className="text-sm font-medium text-white/70">
            Uploads · {uploads.length} {uploads.length === 1 ? "image" : "images"}
            {uploads.length === 120 ? " (showing the newest 120)" : ""}
          </h2>
          {uploads.length === 0 && <p className="text-sm text-white/40">No uploaded images yet.</p>}
          <UploadsGrid images={uploads} />
        </div>
      ) : (
      <div className="space-y-4">
        <form className="flex flex-wrap items-end gap-3" action="/library">
          {folder && <input type="hidden" name="folder" value={folder} />}
          {priv && <input type="hidden" name="private" value="1" />}
          <label className="flex flex-col gap-1 text-xs text-white/60">
            Search
            <input name="q" type="search" defaultValue={q ?? ""} maxLength={200} placeholder="Words in the prompt or model" className={`${field} w-56`} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-white/60">
            Type
            <select name="kind" defaultValue={kind ?? ""} className={field}>
              <option value="">All</option>
              <option value="image">Images</option>
              <option value="video">Videos</option>
              <option value="lipsync">Talking clips</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-white/60">
            Model
            <select name="model" defaultValue={model ?? ""} className={field}>
              <option value="">All</option>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-white/60">
            Status
            <select name="status" defaultValue={status ?? ""} className={field}>
              <option value="">Any</option>
              <option value="succeeded">Succeeded</option>
              <option value="failed">Failed</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-white/60">
            When
            <select name="range" defaultValue={range} className={field}>
              {Object.entries(RANGES).map(([k, r]) => (
                <option key={k} value={k}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <button className="rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-black">Filter</button>
          <Link href={priv ? `/library?private=1${folder ? `&folder=${folder}` : ""}` : folder ? `/library?folder=${folder}` : "/library"} className="pb-1.5 text-sm text-white/60 hover:text-white">
            Clear
          </Link>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-medium text-white/70">
            {priv ? "Private (only you see these)" : activeFolder ? `Folder: ${activeFolder.name}` : "Library"} · {items.length}
            {more ? "+" : ""} {items.length === 1 ? "item" : "items"}
            {q ? ` matching “${q}”` : ""}
          </h2>
          {failed > 0 && (
            // Every failed item in the Library, not just the ones the filters show.
            <ConfirmDeleteButton
              url="/api/generations?status=failed"
              name="failed items"
              label={`Clean up failed (${failed})`}
              question={`Delete all ${failed} failed ${failed === 1 ? "item" : "items"} for good?`}
              className="!px-2 !py-1 !text-xs"
            />
          )}
          {activeFolder && (
            <ConfirmDeleteButton
              url={`/api/folders/${activeFolder.id}`}
              name={activeFolder.name}
              question="Delete folder? Its items stay in the Library."
              leaveTo="/library"
              className="!px-2 !py-1 !text-xs"
            />
          )}
        </div>
        {items.length === 0 && <p className="text-sm text-white/40">Nothing matches these filters.</p>}
        <RefreshWhenDone ids={items.filter((g) => g.status !== "succeeded" && g.status !== "failed").map((g) => g.id)} />
        <LibraryGrid items={items} privateView={priv} />
        {more &&
          (pages < MAX_PAGES ? (
            <div className="flex justify-center">
              <Link href={moreHref()} scroll={false} className="rounded-lg border border-white/15 px-4 py-2 text-sm text-white/80 hover:bg-white/10">
                Load more
              </Link>
            </div>
          ) : (
            <p className="text-center text-sm text-white/40">Showing the newest {PAGE * MAX_PAGES}. Use the search or filters to find older items.</p>
          ))}
      </div>
      )}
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
