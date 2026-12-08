import Link from "next/link";
import { notFound } from "next/navigation";
import type { Scene } from "@/lib/animation/source";
import { requireUser } from "@/lib/auth";
import { getGenerationView, inpaintModels, isEditableAnimation, listGenerations, reviseModels } from "@/lib/generations";
import { estimateImageMicros, formatUsd } from "@/lib/pricing";
import { ImageEditor } from "./image-editor";
import { SceneEditor } from "./scene-editor";

// Edit a result: an animation (pick a scene, tell Claude what to change) or an image (revise or inpaint).
export default async function EditPage({ params, searchParams }: PageProps<"/library/[id]/edit">) {
  const { id } = await params;
  const { asset } = await searchParams;
  const user = await requireUser();
  const g = await getGenerationView(id);
  if (!g || (g.privateTo && g.privateTo !== user.id) || (g.kind !== "image" && g.modelId !== "html-animation")) notFound();

  const header = (title: string, parent: string | null) => (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-3 text-sm text-white/50">
        <Link href={`/library/${g.id}`} className="hover:text-white">
          ← Back
        </Link>
        {parent && (
          <Link href={parent.startsWith("/") ? parent : `/library/${parent}/edit`} className="hover:text-white">
            Edit the version before this one
          </Link>
        )}
      </div>
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="line-clamp-2 text-sm text-white/60">{g.prompt}</p>
    </div>
  );

  if (g.kind === "image") {
    const images = g.assets.filter((a) => a.type === "image");
    const current = images.find((a) => a.id === asset) ?? images[0];
    const [versions, revise, inpaint] = await Promise.all([
      current ? listGenerations({ revisionOf: current.id, limit: 50 }) : Promise.resolve([]),
      reviseModels(),
      inpaintModels(),
    ]);
    // Made from an uploaded image (no parent result): "the version before" is that upload's editor.
    const parent = typeof g.inputs.revisionOf === "string" ? (g.parentId ?? `/edit/${g.inputs.revisionOf}`) : null;
    return (
      <div className="mx-auto max-w-5xl space-y-6 p-6">
        {header("Edit image", parent)}
        {g.status === "succeeded" && current ? (
          <ImageEditor
            key={current.id}
            editUrl={`/api/generations/${g.id}/edit`}
            images={images}
            current={current}
            reviseModels={revise.map((m) => ({ id: m.id, name: m.name, price: formatUsd(estimateImageMicros(m.pricing, null, 1)) }))}
            inpaintModels={inpaint.map((m) => ({ id: m.id, name: m.name, usd: m.pricing.usd, perMegapixel: m.pricing.unit === "megapixel" }))}
            versions={versions}
          />
        ) : (
          <p className="rounded-lg border border-white/10 p-4 text-sm text-white/60">This image isn&apos;t finished yet. Come back when it is.</p>
        )}
      </div>
    );
  }

  const versions = await listGenerations({ editOf: g.id, limit: 50 });
  const scenes = (Array.isArray(g.inputs.scenes) ? g.inputs.scenes : []) as Scene[];
  const video = g.assets.find((a) => a.type === "video") ?? null;
  const parent = typeof g.inputs.editOf === "string" ? g.inputs.editOf : null;

  return (
    <div className="space-y-6">
      {header("Edit video", parent)}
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
