import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { episodeChoices, episodesOf } from "@/lib/calendar";
import { EmptyState, PageHeader } from "@/components/ui";
import { designImageUrls, listDesigns } from "@/lib/design";
import { filedFolders, listProjects } from "@/lib/folders";
import { DeleteTileButton } from "../delete-tile-button";
import { FileButtons } from "../file-buttons";
import { PrivateMark, PrivateToggle } from "../private-toggle";
import { DesignThumb } from "./design-thumb";
import { NewDesignButton } from "./new-design-button";

// Designs: still images built from layers, exported to the library as PNGs.
export default async function DesignsPage() {
  const user = await requireUser();
  const designs = await listDesigns(user);
  const ids = designs.map((d) => d.id);
  const [images, projects, filed, inEpisodes, choices] = await Promise.all([
    designImageUrls(designs.map((d) => d.doc), true),
    listProjects(user),
    filedFolders("design", ids),
    episodesOf(user, "design", ids),
    episodeChoices(user),
  ]);
  return (
    <div>
      <PageHeader
        icon="palette"
        eyebrow="Designs"
        title="Designs"
        description="Build an image from layers: photos, text, shapes and lines, with borders, shadows and gradients. Add pages for a carousel. Export each page to the library as a PNG."
        actions={<NewDesignButton />}
      />
      {designs.length === 0 ? (
        <EmptyState icon="palette" title="No designs yet." />
      ) : (
        <ul className="grid grid-cols-3 gap-5">
          {designs.map((d) => {
            const pages = d.doc.pages.length;
            const layers = d.doc.pages.reduce((sum, p) => sum + p.layers.length, 0);
            const meta = `${d.doc.width}×${d.doc.height} · ${pages > 1 ? `${pages} pages` : `${layers} layer${layers === 1 ? "" : "s"}`} · edited ${new Date(d.updatedAt).toLocaleDateString()}`;
            return (
              <li key={d.id} className="group relative min-w-0">
                <Link href={`/designs/${d.id}`} className="block space-y-2">
                  <div className="aspect-square rounded-card bg-dots p-3 shadow-card transition-transform duration-(--dur-fast) group-hover:-translate-y-0.5">
                    <DesignThumb doc={d.doc} images={images} className="rounded-control shadow-card" />
                  </div>
                  <div className="min-w-0 px-1">
                    <p className="truncate text-body font-medium text-ink" title={d.name}>
                      {d.isPrivate && <PrivateMark />}
                      {d.name}
                    </p>
                    <p className="truncate text-caption text-ink-faint" title={meta}>
                      {meta}
                    </p>
                  </div>
                </Link>
                <div className="absolute top-2 right-2 flex items-start gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                  <FileButtons kind="design" id={d.id} projects={projects} filed={filed[d.id] ?? []} episodes={{ choices, in: inEpisodes[d.id] ?? [] }} />
                  <PrivateToggle kind="design" id={d.id} isPrivate={d.isPrivate} size="sm" />
                  <DeleteTileButton url={`/api/designs/${d.id}`} label="Delete this design" question={`Delete “${d.name.trim() || "Untitled design"}”? Its exported PNGs stay in the library.`} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
