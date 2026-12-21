import { coverFor, EmptyState, MediaCard, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { listTemplates } from "@/lib/apps";
import { listCanvases } from "@/lib/canvases";
import { PrivateMark, PrivateToggle } from "../private-toggle";
import { DeleteBoardButton } from "./delete-board-button";
import { NewBoardButton } from "./new-board-button";

export default async function CanvasListPage() {
  const user = await requireUser();
  const [boards, templates] = await Promise.all([listCanvases(user), listTemplates()]);
  return (
    <div>
      <PageHeader icon="canvas"
        title="Canvas"
        description="Boards of connected steps: drop in prompts, images and models, wire them together, and run the whole pipeline. Unchanged steps are reused, so re-running only pays for what you changed."
        actions={<NewBoardButton templates={templates} />}
      />
      {boards.length === 0 ? (
        <EmptyState icon="canvas" title="No boards yet." />
      ) : (
        <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {boards.map((b) => (
            <li key={b.id}>
              <MediaCard
                href={`/canvas/${b.id}`}
                corner="canvas"
                aspect="video"
                overlayText={false}
                title={<>{b.privateTo && <PrivateMark />}{b.name}</>}
                subtitle={`${b.graph.nodes.length} node${b.graph.nodes.length === 1 ? "" : "s"} · edited ${b.updatedAt.toLocaleString()}`}
                action={
                  <span className="flex items-start gap-1">
                    <PrivateToggle kind="board" id={b.id} isPrivate={Boolean(b.privateTo)} size="sm" />
                    <DeleteBoardButton id={b.id} name={b.name} />
                  </span>
                }
              >
                {/* A dotted board over the tile's own soft colour. */}
                <div aria-hidden="true" className="absolute inset-0 opacity-30" style={{ backgroundImage: coverFor(b.id) }} />
                <div aria-hidden="true" className="bg-dots absolute inset-0" />
              </MediaCard>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
