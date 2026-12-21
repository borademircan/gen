import { PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { listCharacters } from "@/lib/characters";
import { getImageAsset, keyframeModel, listGenerations, listModels } from "@/lib/generations";
import { listRecentImages } from "@/lib/uploads";
import type { CharacterOption, ModelOption } from "../create-image";
import { CreateVideo } from "./create-video";

// ?start=<assetId> preselects a start frame; ?character=<id> preselects a character.
export default async function VideoPage({ searchParams }: PageProps<"/video">) {
  const user = await requireUser();
  const { start, character } = await searchParams;
  const [models, recent, images, startAsset, chars, kf, tts] = await Promise.all([
    listModels("video"),
    listGenerations({ kind: "video", limit: 24 }),
    listRecentImages(24),
    typeof start === "string" ? getImageAsset(user, start) : Promise.resolve(null),
    listCharacters(user),
    keyframeModel(),
    listModels("tts"),
  ]);
  const option = (m: (typeof models)[number]): ModelOption => ({
    id: m.id,
    name: m.name,
    description: m.description,
    tier: m.tier,
    pricing: m.pricing,
    capabilities: m.capabilities,
  });
  const options = models.map(option);
  const characters: CharacterOption[] = chars.map((c) => ({
    id: c.id,
    name: c.name,
    coverUrl: c.cover?.url ?? null,
    hasLora: c.hasLora,
    seedanceAssets: c.seedanceAssets,
  }));
  // Characters need a keyframe model, except on Seedance with authorized BytePlus assets.
  const usable = characters.filter((c) => kf || (c.seedanceAssets ?? 0) > 0);
  const initialCharacter =
    !startAsset && typeof character === "string" && characters.some((c) => c.id === character) ? character : null;
  return (
    <>
      <PageHeader icon="video" title="Video" description="Describe a clip, or start it from a frame or a character, and generate it." />
      <CreateVideo
        models={options}
        initial={recent}
        libraryImages={images}
        initialStart={startAsset}
        characters={usable}
        initialCharacterId={usable.some((c) => c.id === initialCharacter) ? initialCharacter : null}
        keyframe={kf ? { name: kf.name, pricing: kf.pricing } : null}
        voiceModels={tts.map(option)}
      />
    </>
  );
}
