import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { createAudioUpload, createMaskUpload, createUpload } from "@/lib/uploads";

// Multipart upload of one image under the field name "file".
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
  try {
    // ?kind=audio for voice tracks, ?kind=mask for a painted inpainting mask; images otherwise.
    const kind = new URL(req.url).searchParams.get("kind");
    const asset = kind === "audio" ? await createAudioUpload(user, file) : kind === "mask" ? await createMaskUpload(user, file) : await createUpload(user, file);
    return NextResponse.json({ asset }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
