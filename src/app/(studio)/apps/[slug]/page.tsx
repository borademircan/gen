import Link from "next/link";
import { notFound } from "next/navigation";
import { getApp, planApp } from "@/lib/apps";
import { requireUser } from "@/lib/auth";
import { listCharacters } from "@/lib/characters";
import { listGenerations } from "@/lib/generations";
import { listRecentImages } from "@/lib/uploads";
import { Icon, PageHeader } from "@/components/ui";
import { NewBoardButton } from "../../canvas/new-board-button";
import { ConfirmDeleteButton } from "../../confirm-delete-button";
import { AppRunner } from "./app-runner";

export default async function AppPage({ params }: PageProps<"/apps/[slug]">) {
  const user = await requireUser();
  const { slug } = await params;
  const recipe = await getApp(slug);
  if (!recipe) notFound();
  const [plan, images, recent, chars] = await Promise.all([
    planApp(recipe),
    listRecentImages(24),
    listGenerations({ appSlug: recipe.slug, limit: 24 }),
    recipe.inputs.some((i) => i.type === "character") ? listCharacters(user) : Promise.resolve([]),
  ]);
  return (
    <div>
      <PageHeader
        eyebrow={
          <Link href="/apps" className="inline-flex items-center gap-1 hover:text-ink">
            <Icon name="back" className="size-3.5" />
            Apps
          </Link>
        }
        title={recipe.name}
        description={recipe.description}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <NewBoardButton template={`app:${recipe.slug}`} label="Open as board" />
            <ConfirmDeleteButton url={`/api/apps/${recipe.slug}`} name={recipe.name} question="Delete app? Past runs stay in the Library." leaveTo="/apps" />
          </div>
        }
      />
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
