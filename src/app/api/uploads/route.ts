import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { createAudioUpload, createUpload } from "@/lib/uploads";

// Multipart upload of one image under the field name "file".
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
  try {
    // ?kind=audio for voice tracks; images otherwise.
    const audio = new URL(req.url).searchParams.get("kind") === "audio";
    const asset = audio ? await createAudioUpload(user, file) : await createUpload(user, file);
    return NextResponse.json({ asset }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
