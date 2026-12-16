import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { designImages, designImageUrls, getDesign } from "@/lib/design";
import { DesignEditor } from "../design-editor";

// One design, open in the editor.
export default async function DesignPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const design = /^[0-9a-f-]{36}$/i.test(id) ? await getDesign(user, id) : null;
  if (!design) notFound();
  const [library, imageUrls] = await Promise.all([designImages(), designImageUrls([design.doc])]);
  return <DesignEditor design={design} library={library} imageUrls={imageUrls} />;
}
