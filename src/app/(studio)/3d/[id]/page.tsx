import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { framedPage } from "@/lib/three/page";
import { publicOrigin } from "@/lib/three/origin";
import { getThreePage, threePageHtml, type ThreePage } from "@/lib/three/pages";
import { Icon, IconLink, Notice, PageHeader, Spinner } from "@/components/ui";
import { KindBadge } from "../kind-badge";
import { RefreshWhileWriting } from "../refresh-while-writing";
import { PageActions } from "./page-actions";
import { ThreeFrame } from "./three-frame";
import { PrivateToggle } from "../../private-toggle";

// One 3D page, running in a sandboxed frame: the iframe's sandbox (no origin, so no session, API or
// navigating Gen) plus a CSP that allows no network but Gen's three.js. It's put in with srcdoc
// because nginx sends X-Frame-Options: DENY for every URL of the site.
const span = (seconds: number) => {
  const s = Math.max(0, seconds);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
};

/** How long it's been going, and when it last moved: if "last moved" keeps growing, it's stuck. */
function ProgressLine({ p }: { p: NonNullable<ThreePage["progress"]> }) {
  return (
    <p className="font-mono text-caption text-ink-muted tabular-nums">
      {span(p.secondsIn)} in
      {p.chars > 0 ? ` · ${(p.chars / 1000).toFixed(1)} k characters written in this step` : p.step.startsWith("Claude") ? " · Claude is thinking before it writes (longer on Best)" : ""}
      {" · "}last moved {span(p.secondsSinceMoved)} ago
    </p>
  );
}

const fileLink =
  "inline-flex items-center gap-1.5 rounded-chip border border-line px-3 py-1.5 text-caption text-ink-muted transition-colors hover:border-line-strong hover:text-ink";

/** A Blender model's Cycles still, and its files to download. */
function BlenderFiles({ renderUrl, modelUrl, title }: { renderUrl: string | null; modelUrl: string | null; title: string }) {
  const name = title.replace(/[^\w -]+/g, "").trim() || "model";
  return (
    <div className="space-y-2">
      {renderUrl && (
        // eslint-disable-next-line @next/next/no-img-element -- a stored render, shown at its own size
        <img src={renderUrl} alt={`${title}, rendered with Cycles`} className="w-full rounded-card border border-line" />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-caption text-ink-faint">Above: the Cycles render from Blender. The viewer shows the shapes and colours of the model; textures show only in the render.</span>
        {renderUrl && (
          <a href={renderUrl} download={`${name}.png`} className={fileLink}>
            <Icon name="download" className="size-3.5" />
            Render (PNG)
          </a>
        )}
        {modelUrl && (
          <a href={modelUrl} download={`${name}.glb`} className={fileLink}>
            <Icon name="download" className="size-3.5" />
            Model (GLB)
          </a>
        )}
      </div>
    </div>
  );
}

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
        <KindBadge engine={page.engine} />
        {page.parentId && (
          <Link href={`/3d/${page.parentId}`} className="inline-flex items-center gap-1.5 text-caption text-ink-muted transition-colors hover:text-ink">
            <Icon name="left" className="size-3.5" />
            The page this was made from
          </Link>
        )}
        <PrivateToggle kind="three" id={page.id} isPrivate={page.isPrivate} size="sm" />
      </div>
      <PageHeader
        title={page.title}
        description={<span className="line-clamp-2">{page.parentId ? `Change: ${page.prompt}` : page.prompt}</span>}
      />
      <RefreshWhileWriting active={page.status === "pending"} />
      {page.status === "pending" && (
        <div className="flex h-[60vh] flex-col items-center justify-center gap-3 rounded-card border border-dashed border-line-strong text-ink-muted">
          <Spinner className="size-6" />
          <p className="text-body text-ink">{page.progress?.step ?? "Starting…"}</p>
          {page.progress && <ProgressLine p={page.progress} />}
          <p className="text-caption text-ink-faint">
            {page.engine === "blender"
              ? "Usually a few minutes: Claude writes the script, then this server builds and renders it. A few minutes more for each fix round."
              : "Usually a minute or two, plus a minute or two for each version and fix round."}
          </p>
        </div>
      )}
      {page.status === "failed" && (
        <Notice tone="danger" title={page.engine === "blender" ? "The model wasn't made" : "The page wasn't made"}>
          {page.error ?? "Something went wrong."}
        </Notice>
      )}
      {html && (
        <>
          <ThreeFrame srcDoc={framedPage(html, await publicOrigin())} title={page.title} />
          {page.engine === "blender" && <BlenderFiles renderUrl={page.renderUrl} modelUrl={page.modelUrl} title={page.title} />}
          <PageActions id={page.id} title={page.title} share={page.share} isPrivate={page.isPrivate} origin={await publicOrigin()} />
        </>
      )}
    </div>
  );
}
