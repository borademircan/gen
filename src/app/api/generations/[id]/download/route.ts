import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { attachment, generationDownload, zipStream } from "@/lib/downloads";
import { readObject } from "@/lib/storage";

const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", wav: "audio/wav", txt: "text/plain" };

// GET: saves a library item. One file comes as itself; an item with several files comes as a zip.
export async function GET(_req: Request, ctx: RouteContext<"/api/generations/[id]/download">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const files = await generationDownload(user, (await ctx.params).id);
    if (files.length > 1) {
      return new Response(zipStream(files), { headers: { "Content-Type": "application/zip", ...attachment(`${files[0].path.replace(/-1\.[^.]+$/, "")}.zip`) } });
    }
    const [f] = files;
    const ext = f.path.split(".").pop() ?? "";
    return new Response(new Uint8Array(await readObject(f.key)), {
      headers: { "Content-Type": TYPES[ext] ?? "application/octet-stream", "X-Content-Type-Options": "nosniff", ...attachment(f.path) },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
