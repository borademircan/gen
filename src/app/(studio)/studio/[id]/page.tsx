import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { listGenerations } from "@/lib/generations";
import { getStudioProject, studioMedia } from "@/lib/studio";
import { StudioEditor } from "../studio-editor";

export default async function StudioProjectPage({ params }: PageProps<"/studio/[id]">) {
  const user = await requireUser();
  const project = await getStudioProject(user, (await params).id);
  if (!project) notFound();
  const [media, renders] = await Promise.all([studioMedia(), listGenerations({ studioProjectId: project.id, limit: 20 })]);
  return <StudioEditor project={project} media={media} renders={renders} />;
}
