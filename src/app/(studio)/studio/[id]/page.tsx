import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getGenerationView, listGenerations, listModels } from "@/lib/generations";
import { getStudioProject, studioMedia } from "@/lib/studio";
import type { ModelOption } from "../../create-image";
import { StudioEditor } from "../studio-editor";

export default async function StudioProjectPage({ params }: PageProps<"/studio/[id]">) {
  const user = await requireUser();
  const project = await getStudioProject(user, (await params).id);
  if (!project) notFound();
  const genIds = project.timeline.scenes.flatMap((s) => (s.type === "gen" ? [s.generationId] : []));
  const [media, renders, videoModels, generating] = await Promise.all([
    studioMedia(),
    listGenerations({ studioProjectId: project.id, limit: 20 }),
    listModels("video"),
    Promise.all(genIds.map((id) => getGenerationView(id))),
  ]);
  const option = (m: (typeof videoModels)[number]): ModelOption => ({ id: m.id, name: m.name, description: m.description, tier: m.tier, pricing: m.pricing, capabilities: m.capabilities });
  // Models that can start and end on given frames make the scenes generated between two others;
  // models that start on an image animate the storyboard's frames.
  const bridgeModels = videoModels.filter((m) => m.capabilities.supportsEndImage).map(option);
  const animateModels = videoModels.filter((m) => m.capabilities.supportsStartImage).map(option);
  return (
    <StudioEditor
      project={project}
      media={media}
      renders={renders}
      bridgeModels={bridgeModels}
      animateModels={animateModels}
      generating={generating.filter((g): g is NonNullable<typeof g> => Boolean(g))}
    />
  );
}
