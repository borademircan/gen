import Link from "next/link";
import { notFound } from "next/navigation";
import type { Scene } from "@/lib/animation/source";
import { getGenerationView, isEditableAnimation, listGenerations } from "@/lib/generations";
import { SceneEditor } from "./scene-editor";

// Edit an animation: pick a scene, tell Claude what to change, and get a new version.
export default async function EditVideoPage({ params }: PageProps<"/library/[id]/edit">) {
  const { id } = await params;
  const g = await getGenerationView(id);
  if (!g || g.modelId !== "html-animation") notFound();
  const versions = await listGenerations({ editOf: g.id, limit: 50 });
  const scenes = (Array.isArray(g.inputs.scenes) ? g.inputs.scenes : []) as Scene[];
  const video = g.assets.find((a) => a.type === "video") ?? null;
  const parent = typeof g.inputs.editOf === "string" ? g.inputs.editOf : null;

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-3 text-sm text-white/50">
          <Link href={`/library/${g.id}`} className="hover:text-white">
            ← Back to the video
          </Link>
          {parent && (
            <Link href={`/library/${parent}/edit`} className="hover:text-white">
              Edit the version before this one
            </Link>
          )}
        </div>
        <h1 className="text-xl font-semibold">Edit video</h1>
        <p className="line-clamp-2 text-sm text-white/60">{g.prompt}</p>
      </div>
      {isEditableAnimation(g) && video ? (
        <SceneEditor id={g.id} videoUrl={video.url} scenes={scenes} versions={versions} />
      ) : (
        <p className="rounded-lg border border-white/10 p-4 text-sm text-white/60">
          {g.status !== "succeeded"
            ? "This video isn't finished yet. Come back when it is."
            : "This video can't be edited: it was made before editing existed. Make it again to edit it."}
        </p>
      )}
    </div>
  );
}
