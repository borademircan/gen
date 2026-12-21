import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { listWebPages } from "@/lib/webpages/pages";
import { EmptyState, Icon, PageHeader, Spinner } from "@/components/ui";
import { DeleteTileButton } from "../delete-tile-button";
import { PrivateMark, PrivateToggle } from "../private-toggle";
import { RefreshWhileWriting } from "../3d/refresh-while-writing";
import { PagesCreate } from "./pages-create";

// Pages: webpages Claude writes from a prompt, each shown running in a sandbox and revised with another prompt.
export default async function PagesPage() {
  const user = await requireUser();
  const pages = await listWebPages(user);
  return (
    <div className="space-y-8 pb-36">
      <PageHeader icon="browser" eyebrow="Pages" title="Pages" description="Describe a webpage. Claude writes it, and you see it running here; revise it with another prompt." />
      <PagesCreate />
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
                  {p.thumbUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- a stored WebP still
                    <img src={p.thumbUrl} alt="" loading="lazy" className="size-full object-cover object-top" />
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
                  </p>
                  <p className="line-clamp-2 text-caption text-ink-muted">{p.parentId ? `Revision: ${p.prompt}` : p.prompt}</p>
                  <p className="truncate text-caption text-ink-faint">
                    {p.status === "pending" ? (p.progress?.step ?? "Starting…") : p.status === "failed" ? "Failed" : new Date(p.createdAt).toLocaleDateString()}
                  </p>
                </div>
              </Link>
              <div className="absolute top-2 right-2 flex items-start gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                <PrivateToggle kind="page" id={p.id} isPrivate={p.isPrivate} size="sm" />
                <DeleteTileButton url={`/api/pages/${p.id}`} label="Delete this page" question={`Delete “${p.title}”? Its other versions stay.`} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
