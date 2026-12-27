import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { latestVersions, listWebPages } from "@/lib/webpages/pages";
import { EmptyState, Icon, PageHeader, Spinner } from "@/components/ui";
import { DeleteTileButton } from "../delete-tile-button";
import { PrivateMark, PrivateToggle } from "../private-toggle";
import { RefreshWhileWriting } from "../3d/refresh-while-writing";

// Pages: webpages Claude writes from a prompt, each shown running in a sandbox and revised with another prompt.
export default async function PagesPage() {
  const user = await requireUser();
  // One tile per page: its newest version, with the others folded in (they're on its page).
  const pages = latestVersions(await listWebPages(user));
  return (
    <div className="space-y-8 pb-36">
      <PageHeader
        icon="browser"
        eyebrow="Pages"
        title="Pages"
        description="Make a webpage from the Generate box (choose Page): Claude writes it, or a team of agents builds it while you watch. It runs here, and you revise it with another prompt."
      />
      <RefreshWhileWriting active={pages.some((p) => p.status === "pending" || p.thumbComing)} />
      {pages.length === 0 ? (
        <EmptyState icon="browser" title="No pages yet." />
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {pages.map((p) => (
            <li key={p.id} className="group relative min-w-0">
              <Link
                href={`/pages/${p.id}`}
                className="glass-2 block overflow-hidden rounded-card shadow-card transition-transform duration-(--dur-fast) group-hover:-translate-y-0.5"
              >
                <div className="flex aspect-video items-center justify-center bg-surface-2 text-ink-faint">
                  {p.cover ? (
                    // eslint-disable-next-line @next/next/no-img-element -- a stored WebP still
                    <img src={p.cover} alt="" loading="lazy" className="size-full object-cover object-top" />
                  ) : p.status === "pending" ? (
                    <Spinner className="size-5" />
                  ) : (
                    <Icon name={p.status === "failed" ? "warning" : "browser"} className="size-6" />
                  )}
                </div>
                <div className="space-y-1.5 p-4">
                  <p className="flex items-center gap-2 pr-8 text-body font-medium text-ink">
                    {p.status === "pending" ? <Spinner className="size-4" /> : <Icon name={p.status === "failed" ? "warning" : "browser"} className="size-4 shrink-0" />}
                    <span className="truncate" title={p.title}>
                      {p.isPrivate && <PrivateMark />}
                      {p.title}
                    </span>
                    {p.versions > 1 && <span className="shrink-0 rounded-full bg-surface-3 px-2 text-caption text-ink-muted">v{p.versions}</span>}
                  </p>
                  <p className="line-clamp-2 text-caption text-ink-muted">{p.parentId ? `Revision: ${p.prompt}` : p.prompt}</p>
                  <p className="truncate text-caption text-ink-faint">
                    {p.status === "pending" ? (p.progress?.step ?? "Starting…") : p.status === "failed" ? "Failed" : new Date(p.createdAt).toLocaleDateString()}
                  </p>
                </div>
              </Link>
              <div className="absolute top-2 right-2 flex items-start gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                <PrivateToggle kind="page" id={p.id} isPrivate={p.isPrivate} size="sm" />
                <DeleteTileButton url={`/api/pages/${p.id}?versions=all`} label="Delete this page" question={`Delete “${p.title}”${p.versions > 1 ? ` and all ${p.versions} of its versions` : ""}?`} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
