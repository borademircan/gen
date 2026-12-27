import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getGenerationView, listModels } from "@/lib/generations";
import { secret } from "@/lib/secrets";
import { getStudioProject, studioAudio, studioAudioByIds, studioMedia, studioMediaByIds } from "@/lib/studio";
import { timelineAssetIds, withProjectItems } from "@/lib/studio-timeline";
import type { ModelOption } from "../../create-image";
import { StudioEditor } from "../studio-editor";
import { StudioBuildView } from "../studio-build";
import { getVideoBuild } from "@/lib/studio-agents";

export default async function StudioProjectPage({ params }: PageProps<"/studio/[id]">) {
  const user = await requireUser();
  const project = await getStudioProject(user, (await params).id);
  if (!project) notFound();
  // While a team of agents edits it, the team at work instead of the editor (which would save over them).
  const build = getVideoBuild(project.id);
  if (build && build.phase !== "done" && build.phase !== "failed") return <StudioBuildView id={project.id} initial={build} />;
  const genIds = [
    ...project.timeline.scenes.flatMap((s) => (s.type === "gen" ? [s.generationId] : [])),
    ...project.timeline.sounds.flatMap((s) => (!s.assetId && s.generationId ? [s.generationId] : [])),
  ];
  // The newest library items for the pickers, plus every item this project already uses, however old.
  const used = timelineAssetIds(project.timeline);
  const [recentMedia, recentAudio, usedMedia, usedAudio, videoModels, voiceModels, generating] = await Promise.all([
    studioMedia(),
    studioAudio(),
    studioMediaByIds(user, used.media),
    studioAudioByIds(user, used.audio),
    listModels("video"),
    listModels("tts"),
    Promise.all(genIds.map((id) => getGenerationView(id))),
  ]);
  const media = withProjectItems(recentMedia, usedMedia);
  const audio = withProjectItems(recentAudio, usedAudio);
  const option = (m: (typeof videoModels)[number]): ModelOption => ({ id: m.id, name: m.name, description: m.description, tier: m.tier, pricing: m.pricing, capabilities: m.capabilities });
  // Models that can start and end on given frames make the scenes generated between two others;
  // models that start on an image animate the storyboard's frames.
  const bridgeModels = videoModels.filter((m) => m.capabilities.supportsEndImage).map(option);
  const animateModels = videoModels.filter((m) => m.capabilities.supportsStartImage).map(option);
  return (
    <StudioEditor
      project={project}
      media={media}
      bridgeModels={bridgeModels}
      animateModels={animateModels}
      audio={audio}
      voiceModels={voiceModels.map(option)}
      musicEngines={{ elevenlabs: Boolean(secret("FAL_KEY")), suno: Boolean(secret("SUNO_API_KEY")) }}
      generating={generating.filter((g): g is NonNullable<typeof g> => Boolean(g))}
    />
  );
}
