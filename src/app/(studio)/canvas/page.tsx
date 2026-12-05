import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { listTemplates } from "@/lib/apps";
import { listCanvases } from "@/lib/canvases";
import { DeleteBoardButton } from "./delete-board-button";
import { NewBoardButton } from "./new-board-button";

export default async function CanvasListPage() {
  const user = await requireUser();
  const [boards, templates] = await Promise.all([listCanvases(user), listTemplates()]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Canvas</h2>
          <p className="text-sm text-white/60">
            Boards of connected steps: drop in prompts, images and models, wire them together, and run the whole pipeline. Unchanged steps
            are reused, so re-running only pays for what you changed.
          </p>
        </div>
        <NewBoardButton templates={templates} />
      </div>
      {boards.length === 0 ? (
        <p className="text-sm text-white/40">No boards yet.</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {boards.map((b) => (
            <li key={b.id} className="space-y-3 rounded-xl border border-white/10 bg-white/5 p-4 hover:border-white/30">
              <Link href={`/canvas/${b.id}`} className="block space-y-1">
                <p className="font-medium">{b.name}</p>
                <p className="text-xs text-white/40">
                  {b.graph.nodes.length} node{b.graph.nodes.length === 1 ? "" : "s"} · edited {b.updatedAt.toLocaleString()}
                </p>
              </Link>
              <DeleteBoardButton id={b.id} name={b.name} className="!px-2 !py-1 !text-xs" />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
