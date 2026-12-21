import { requireUser } from "@/lib/auth";
import { episodeChoices, episodesOf } from "@/lib/calendar";
import { EmptyState, MediaCard, PageHeader } from "@/components/ui";
import { filedFolders, listProjects } from "@/lib/folders";
import { listStudioProjects, studioCovers } from "@/lib/studio";
import { timecode, totalLength } from "@/lib/studio-timeline";
import { DeleteTileButton } from "../delete-tile-button";
import { FileButtons } from "../file-buttons";
import { PrivateMark, PrivateToggle } from "../private-toggle";
import { NewProjectButton } from "./new-project-button";
import { StudioCover } from "./studio-cover";

// Clip colours on a project tile's strip, by kind (colour screens and title cards use their own colour).
const KIND_COLOR = { video: "var(--color-port-video)", gen: "var(--color-accent)", image: "var(--color-port-image)" } as const;

// Studio: videos edited from library clips, images, color screens and title cards.
export default async function StudioListPage() {
  const user = await requireUser();
  const projects = await listStudioProjects(user);
  const ids = projects.map((p) => p.id);
  const [folderTree, filed, covers, inEpisodes, choices] = await Promise.all([
    listProjects(user),
    filedFolders("studio", ids),
    studioCovers(user, projects),
    episodesOf(user, "studio", ids),
    episodeChoices(user),
  ]);
  return (
    <div>
      <PageHeader icon="studio"
        eyebrow="Studio"
        title="Studio"
        description="Put library clips, images, color screens and title cards in order, add transitions between them, trim to the frame, and render one video."
        actions={<NewProjectButton />}
      />
      {projects.length === 0 ? (
        <EmptyState icon="studio" title="No Studio videos yet." />
      ) : (
        <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((p) => (
            <li key={p.id} className="group relative">
              <MediaCard
                href={`/studio/${p.id}`}
                aspect="video"
                corner="studio"
                overlayText={false}
                title={<>{p.isPrivate && <PrivateMark />}{p.name}</>}
                subtitle={
                  <>
                    {p.timeline.scenes.length} scene{p.timeline.scenes.length === 1 ? "" : "s"} · <span className="font-mono tabular-nums">{timecode(totalLength(p.timeline))}</span> · {p.timeline.ratio} · edited{" "}
                    {new Date(p.updatedAt).toLocaleString()}
                  </>
                }
              >
                {covers[p.id] ? <StudioCover cover={covers[p.id]} /> : <div className="absolute inset-0 bg-dots opacity-60" />}
                {p.timeline.scenes.length > 0 && (
                  <div className="absolute inset-x-4 bottom-4 flex h-2.5 gap-0.5 overflow-hidden rounded-full">
                    {p.timeline.scenes.map((s) => (
                      <span
                        key={s.id}
                        style={{ flex: s.d, background: s.type === "color" || s.type === "text" ? s.color : KIND_COLOR[s.type] }}
                        className="rounded-full"
                      />
                    ))}
                  </div>
                )}
              </MediaCard>
              <div className="absolute top-2 right-2 flex items-start gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                <FileButtons kind="studio" id={p.id} projects={folderTree} filed={filed[p.id] ?? []} episodes={{ choices, in: inEpisodes[p.id] ?? [] }} />
                <PrivateToggle kind="studio" id={p.id} isPrivate={p.isPrivate} size="sm" />
                <DeleteTileButton url={`/api/studio/${p.id}`} label="Delete this video" question={`Delete “${p.name.trim() || "Untitled video"}”? Its renders stay in the library.`} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
