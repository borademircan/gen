import { requireUser } from "@/lib/auth";
import { listRecentImages } from "@/lib/uploads";
import { EditStart } from "./edit-start";

// Edit: upload an image, or pick one from the library, and open it in the image editor.
export default async function EditStartPage() {
  await requireUser();
  const images = await listRecentImages(60);
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold">Edit an image</h1>
        <p className="text-sm text-white/60">Upload a picture or pick one from the library, then change it with an instruction or by painting over a part.</p>
      </div>
      <EditStart images={images} />
    </div>
  );
}
