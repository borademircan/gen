import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { designImages, designImageUrls, getDesign } from "@/lib/design";
import { getDesignBuild } from "@/lib/design-agents";
import { DesignBuildView } from "../design-build";
import { DesignEditor } from "../design-editor";

// One design, open in the editor; while a team of agents draws it, the team at work instead.
export default async function DesignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ editor?: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const design = /^[0-9a-f-]{36}$/i.test(id) ? await getDesign(user, id) : null;
  if (!design) notFound();
  const build = getDesignBuild(design.id);
  if (build && build.phase !== "done" && !(await searchParams).editor) return <DesignBuildView id={design.id} initial={build} />;
  const [library, imageUrls] = await Promise.all([designImages(), designImageUrls([design.doc])]);
  return <DesignEditor design={design} library={library} imageUrls={imageUrls} />;
}
