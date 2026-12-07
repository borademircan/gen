import Link from "next/link";
import { notFound } from "next/navigation";
import { getApp, planApp } from "@/lib/apps";
import { listCharacters } from "@/lib/characters";
import { listGenerations } from "@/lib/generations";
import { listRecentImages } from "@/lib/uploads";
import { NewBoardButton } from "../../canvas/new-board-button";
import { ConfirmDeleteButton } from "../../confirm-delete-button";
import { AppRunner } from "./app-runner";

export default async function AppPage({ params }: PageProps<"/apps/[slug]">) {
  const { slug } = await params;
  const recipe = await getApp(slug);
  if (!recipe) notFound();
  const [plan, images, recent, chars] = await Promise.all([
    planApp(recipe),
    listRecentImages(24),
    listGenerations({ appSlug: recipe.slug, limit: 24 }),
    recipe.inputs.some((i) => i.type === "character") ? listCharacters() : Promise.resolve([]),
  ]);
  return (
    <div className="space-y-6">
      <Link href="/apps" className="text-sm text-white/60 hover:text-white">
        ← Apps
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{recipe.name}</h2>
          <p className="text-sm text-white/60">{recipe.description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <NewBoardButton template={`app:${recipe.slug}`} label="Open as board" />
          <ConfirmDeleteButton url={`/api/apps/${recipe.slug}`} name={recipe.name} question="Delete app? Past runs stay in the Library." leaveTo="/apps" />
        </div>
      </div>
      <AppRunner
        recipe={recipe}
        steps={plan.map((p) => ({ id: p.id, type: p.type, modelName: p.model?.name ?? null, estMicros: p.estMicros }))}
        images={images}
        characters={chars.map((c) => ({ id: c.id, name: c.name, coverUrl: c.cover?.url ?? null }))}
        initial={recent}
      />
    </div>
  );
}
