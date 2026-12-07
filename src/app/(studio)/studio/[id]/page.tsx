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
  // Models that can start and end on given frames make the scenes generated between two others.
  const bridgeModels: ModelOption[] = videoModels
    .filter((m) => m.capabilities.supportsEndImage)
    .map((m) => ({ id: m.id, name: m.name, description: m.description, tier: m.tier, pricing: m.pricing, capabilities: m.capabilities }));
  return (
    <StudioEditor
      project={project}
      media={media}
      renders={renders}
      bridgeModels={bridgeModels}
      generating={generating.filter((g): g is NonNullable<typeof g> => Boolean(g))}
    />
  );
}
