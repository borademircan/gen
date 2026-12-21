import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { listThreePages } from "@/lib/three/pages";
import { EmptyState, Icon, PageHeader, Spinner } from "@/components/ui";
import { DeleteTileButton } from "../delete-tile-button";
import { PrivateMark, PrivateToggle } from "../private-toggle";
import { KindBadge } from "./kind-badge";
import { RefreshWhileWriting } from "./refresh-while-writing";
import { ThreeCreate } from "./three-create";

// 3D: interactive three.js pages Claude writes from a prompt, and 3D videos recorded from them.
export default async function ThreeDPage() {
  const user = await requireUser();
  const pages = await listThreePages(user);
  return (
    <div className="space-y-8 pb-36">
      <PageHeader
        icon="model"
        eyebrow="3D"
        title="3D"
        description="Describe a 3D scene. Claude builds it with three.js as a page you can explore, or as a video for the library."
      />
      <ThreeCreate />
      <RefreshWhileWriting active={pages.some((p) => p.status === "pending" || p.thumbComing)} />
      {pages.length === 0 ? (
        <EmptyState icon="model" title="No 3D pages yet." />
      ) : (
        <ul className="grid grid-cols-3 gap-4">
          {pages.map((p) => (
            <li key={p.id} className="group relative min-w-0">
              <Link
                href={`/3d/${p.id}`}
                className="glass-2 block overflow-hidden rounded-card shadow-card transition-transform duration-(--dur-fast) group-hover:-translate-y-0.5"
              >
                <div className="flex aspect-video items-center justify-center bg-surface-2 text-ink-faint">
                  {p.thumbUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- a stored WebP still
                    <img src={p.thumbUrl} alt="" loading="lazy" className="size-full object-cover" />
                  ) : p.status === "pending" ? (
                    <Spinner className="size-5" />
                  ) : (
                    <Icon name={p.status === "failed" ? "warning" : "model"} className="size-6" />
                  )}
                </div>
                <div className="space-y-1.5 p-4">
                <p className="flex items-center gap-2 pr-8 text-body font-medium text-ink">
                  {p.status === "pending" ? <Spinner className="size-4" /> : <Icon name={p.status === "failed" ? "warning" : "model"} className="size-4 shrink-0" />}
                  <span className="truncate" title={p.title}>
                    {p.isPrivate && <PrivateMark />}
                    {p.title}
                  </span>
                </p>
                <p className="line-clamp-2 text-caption text-ink-muted">{p.parentId ? `Change: ${p.prompt}` : p.prompt}</p>
                <p className="flex items-center gap-2 text-caption text-ink-faint">
                  <KindBadge engine={p.engine} />
                  <span className="truncate">
                  {p.status === "pending" ? (p.progress?.step ?? "Starting…") : p.status === "failed" ? "Failed" : new Date(p.createdAt).toLocaleDateString()}
                  </span>
                </p>
                </div>
              </Link>
              <div className="absolute top-2 right-2 flex items-start gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                <PrivateToggle kind="three" id={p.id} isPrivate={p.isPrivate} size="sm" />
                <DeleteTileButton url={`/api/three/${p.id}`} label="Delete this page" question={`Delete “${p.title}”? Videos made from it stay in the library.`} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
