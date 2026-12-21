import { PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { listCharacters } from "@/lib/characters";
import { listGenerations, listModels } from "@/lib/generations";
import { CreateImage, type CharacterOption, type ModelOption } from "../create-image";

// ?character=<id> preselects a character (from the Characters page).
export default async function ImagePage({ searchParams }: PageProps<"/image">) {
  const user = await requireUser();
  const { character } = await searchParams;
  const [models, recent, chars] = await Promise.all([
    listModels("image"),
    listGenerations({ kind: "image", limit: 24 }),
    listCharacters(user),
  ]);
  const options: ModelOption[] = models.map((m) => ({
    id: m.id,
    name: m.name,
    description: m.description,
    tier: m.tier,
    pricing: m.pricing,
    capabilities: m.capabilities,
  }));
  const characters: CharacterOption[] = chars.map((c) => ({
    id: c.id,
    name: c.name,
    coverUrl: c.cover?.url ?? null,
    hasLora: c.hasLora,
  }));
  const initialCharacter = typeof character === "string" && characters.some((c) => c.id === character) ? character : null;
  return (
    <>
      <PageHeader icon="image" title="Image" description="Describe a picture and generate it. Results are saved to the library." />
      <CreateImage models={options} initial={recent} characters={characters} initialCharacterId={initialCharacter} />
    </>
  );
}
