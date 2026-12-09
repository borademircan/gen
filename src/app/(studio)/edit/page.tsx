import { PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { listRecentImages } from "@/lib/uploads";
import { EditStart } from "./edit-start";

// Edit: upload an image, or pick one from the library, and open it in the image editor.
export default async function EditStartPage() {
  await requireUser();
  const images = await listRecentImages(60);
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader icon="edit" title="Edit an image" description="Upload a picture or pick one from the library, then change it with an instruction or by painting over a part." />
      <EditStart images={images} />
    </div>
  );
}
