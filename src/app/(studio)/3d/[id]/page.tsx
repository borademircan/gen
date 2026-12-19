import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { framedPage } from "@/lib/three/page";
import { publicOrigin } from "@/lib/three/origin";
import { getThreePage, threePageHtml } from "@/lib/three/pages";
import { Icon, IconLink, Notice, PageHeader, Spinner } from "@/components/ui";
import { RefreshWhileWriting } from "../refresh-while-writing";
import { PageActions } from "./page-actions";

// One 3D page, running in a sandboxed frame: the iframe's sandbox (no origin, so no session, API or
// navigating Gen) plus a CSP that allows no network but Gen's three.js. It's put in with srcdoc
// because nginx sends X-Frame-Options: DENY for every URL of the site.
export default async function ThreeDPageView({ params }: PageProps<"/3d/[id]">) {
  const { id } = await params;
  const user = await requireUser();
  const page = await getThreePage(user, id);
  if (!page) notFound();
  const html = page.status === "ready" ? await threePageHtml(user, page.id) : null;

  return (
    <div className="space-y-5 pb-36">
      <div className="flex flex-wrap items-center gap-3">
        <IconLink href="/3d" icon="back" label="All 3D pages" size="sm" tip="right" />
        {page.parentId && (
          <Link href={`/3d/${page.parentId}`} className="inline-flex items-center gap-1.5 text-caption text-ink-muted transition-colors hover:text-ink">
            <Icon name="left" className="size-3.5" />
            The page this was made from
          </Link>
        )}
      </div>
      <PageHeader
        title={page.title}
        description={<span className="line-clamp-2">{page.parentId ? `Change: ${page.prompt}` : page.prompt}</span>}
        className="mb-0!"
      />
      <RefreshWhileWriting active={page.status === "pending"} />
      {page.status === "pending" && (
        <div className="flex h-[60vh] flex-col items-center justify-center gap-3 rounded-card border border-dashed border-line-strong text-ink-muted">
          <Spinner className="size-6" />
          <p className="text-body">Claude is writing the page. This usually takes a minute or two.</p>
        </div>
      )}
      {page.status === "failed" && (
        <Notice tone="danger" title="The page wasn't made">
          {page.error ?? "Something went wrong."}
        </Notice>
      )}
      {html && (
        <>
          <iframe
            srcDoc={framedPage(html, await publicOrigin())}
            title={page.title}
            sandbox="allow-scripts allow-pointer-lock"
            referrerPolicy="no-referrer"
            className="h-[70vh] w-full rounded-card bg-black shadow-card"
          />
          <PageActions id={page.id} title={page.title} />
        </>
      )}
    </div>
  );
}
