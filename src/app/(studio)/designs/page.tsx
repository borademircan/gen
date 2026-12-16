import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { EmptyState, PageHeader } from "@/components/ui";
import { designImageUrls, listDesigns } from "@/lib/design";
import { DesignView } from "./design-view";
import { NewDesignButton } from "./new-design-button";

const THUMB = 260;

// Designs: still images built from layers, exported to the library as PNGs.
export default async function DesignsPage() {
  const user = await requireUser();
  const designs = await listDesigns(user);
  const images = await designImageUrls(designs.map((d) => d.doc));
  return (
    <div>
      <PageHeader
        icon="palette"
        eyebrow="Designs"
        title="Designs"
        description="Build an image from layers: photos, text, shapes and lines, with borders, shadows and gradients. Export it to the library as a PNG."
        actions={<NewDesignButton />}
      />
      {designs.length === 0 ? (
        <EmptyState icon="palette" title="No designs yet." />
      ) : (
        <ul className="flex flex-wrap gap-5">
          {designs.map((d) => {
            const scale = THUMB / Math.max(d.doc.width, d.doc.height);
            return (
              <li key={d.id}>
                <Link href={`/designs/${d.id}`} className="group block space-y-2">
                  <div className="flex items-center justify-center rounded-card bg-dots p-3 shadow-card transition-transform duration-(--dur-fast) group-hover:-translate-y-0.5" style={{ width: THUMB + 24, height: THUMB + 24 }}>
                    <DesignView doc={d.doc} images={images} scale={scale} className="rounded-control shadow-card" />
                  </div>
                  <div className="px-1">
                    <p className="line-clamp-1 text-body font-medium text-ink">{d.name}</p>
                    <p className="text-caption text-ink-faint">
                      {d.doc.width}×{d.doc.height} · {d.doc.layers.length} layer{d.doc.layers.length === 1 ? "" : "s"} · edited {new Date(d.updatedAt).toLocaleDateString()}
                    </p>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
