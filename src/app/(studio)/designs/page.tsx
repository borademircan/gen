import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { EmptyState, PageHeader } from "@/components/ui";
import { designImageUrls, listDesigns } from "@/lib/design";
import { DesignThumb } from "./design-thumb";
import { NewDesignButton } from "./new-design-button";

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
        <ul className="grid grid-cols-3 gap-5">
          {designs.map((d) => {
            const meta = `${d.doc.width}×${d.doc.height} · ${d.doc.layers.length} layer${d.doc.layers.length === 1 ? "" : "s"} · edited ${new Date(d.updatedAt).toLocaleDateString()}`;
            return (
              <li key={d.id} className="min-w-0">
                <Link href={`/designs/${d.id}`} className="group block space-y-2">
                  <div className="aspect-square rounded-card bg-dots p-3 shadow-card transition-transform duration-(--dur-fast) group-hover:-translate-y-0.5">
                    <DesignThumb doc={d.doc} images={images} className="rounded-control shadow-card" />
                  </div>
                  <div className="min-w-0 px-1">
                    <p className="truncate text-body font-medium text-ink" title={d.name}>
                      {d.name}
                    </p>
                    <p className="truncate text-caption text-ink-faint" title={meta}>
                      {meta}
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
