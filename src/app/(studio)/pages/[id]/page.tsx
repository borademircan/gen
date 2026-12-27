import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { framedWebPage } from "@/lib/webpages/page";
import { getWebPage, listWebPages, webPageHtml, type WebPage } from "@/lib/webpages/pages";
import { Icon, IconLink, Notice, PageHeader, Spinner, cn } from "@/components/ui";
import { RefreshWhileWriting } from "../../3d/refresh-while-writing";
import { PageActions } from "./page-actions";
import { PrivateToggle } from "../../private-toggle";
import { AgentBuildView } from "./agent-build";

const span = (seconds: number) => {
  const s = Math.max(0, seconds);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
};

/** How long it's been going, and when it last moved: if "last moved" keeps growing, it's stuck. */
function ProgressLine({ p }: { p: NonNullable<WebPage["progress"]> }) {
  return (
    <p className="font-mono text-caption text-ink-muted tabular-nums">
      {span(p.secondsIn)} in
      {p.chars > 0 ? ` · ${(p.chars / 1000).toFixed(1)} k characters written in this step` : p.step.startsWith("Claude") ? " · Claude is thinking before it writes (longer on Best)" : ""}
      {" · "}last moved {span(p.secondsSinceMoved)} ago
    </p>
  );
}

/** Every version in this page's line: from the first prompt through each revision, oldest first. */
function versionLine(all: WebPage[], page: WebPage): WebPage[] {
  const byId = new Map(all.map((p) => [p.id, p]));
  let root = page;
  while (root.parentId && byId.has(root.parentId)) root = byId.get(root.parentId)!;
  const out: WebPage[] = [];
  const walk = (p: WebPage) => {
    out.push(p);
    for (const c of all.filter((x) => x.parentId === p.id)) walk(c);
  };
  walk(root);
  return out.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}

// One page: running in a sandboxed frame, its versions, and a box to revise it with another prompt.
export default async function WebPageView({ params }: PageProps<"/pages/[id]">) {
  const { id } = await params;
  const user = await requireUser();
  const page = await getWebPage(user, id);
  if (!page) notFound();
  const html = page.status === "ready" ? await webPageHtml(user, page.id) : null;
  const versions = versionLine(await listWebPages(user), page);

  return (
    <div className="space-y-5 pb-36">
      <div className="flex flex-wrap items-center gap-3">
        <IconLink href="/pages" icon="back" label="All pages" size="sm" tip="right" />
        {versions.length > 1 && (
          <nav aria-label="Versions" className="flex flex-wrap items-center gap-1.5">
            {versions.map((v, i) => (
              <Link
                key={v.id}
                href={`/pages/${v.id}`}
                aria-current={v.id === page.id ? "page" : undefined}
                title={v.parentId ? `Revision: ${v.prompt}` : v.prompt}
                className={cn(
                  "inline-flex items-center gap-1 rounded-chip border px-2.5 py-1 text-caption transition-colors",
                  v.id === page.id ? "border-line-strong bg-surface-3 text-ink" : "border-line text-ink-muted hover:text-ink",
                )}
              >
                {v.status === "pending" ? <Spinner className="size-3" /> : v.status === "failed" ? <Icon name="warning" className="size-3" /> : null}v{i + 1}
              </Link>
            ))}
          </nav>
        )}
        <PrivateToggle kind="page" id={page.id} isPrivate={page.isPrivate} size="sm" />
      </div>
      <PageHeader title={page.title} description={<span className="line-clamp-2">{page.parentId ? `Revision: ${page.prompt}` : page.prompt}</span>} />
      <RefreshWhileWriting active={page.status === "pending"} />
      {page.status === "failed" && (
        <Notice tone="danger" title="The page wasn't made">
          {page.error ?? "Something went wrong."}
        </Notice>
      )}
      {/* One frame for the agents building it live and for the finished page, so fullscreen carries on from one to the other. */}
      {(page.status === "pending" || html) && (
        <AgentBuildView
          id={page.id}
          title={page.title}
          pending={page.status === "pending"}
          finalDoc={html ? framedWebPage(html) : null}
          fallback={
            <div className="flex h-[60vh] flex-col items-center justify-center gap-3 rounded-card border border-dashed border-line-strong text-ink-muted">
              <Spinner className="size-6" />
              <p className="text-body text-ink">{page.progress?.step ?? "Starting…"}</p>
              {page.progress && <ProgressLine p={page.progress} />}
              <p className="text-caption text-ink-faint">Usually a minute or two, plus a minute or two for each fix round.</p>
            </div>
          }
        />
      )}
      {html && <PageActions id={page.id} title={page.title} />}
    </div>
  );
}
