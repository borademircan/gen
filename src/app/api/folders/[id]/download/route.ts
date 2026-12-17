import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { attachment, folderDownload, zipStream } from "@/lib/downloads";

// GET: a zip of a project's or folder's library items, in its folder structure (a project's folders become subfolders).
export async function GET(_req: Request, ctx: RouteContext<"/api/folders/[id]/download">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const { name, files } = await folderDownload(user, (await ctx.params).id);
    return new Response(zipStream(files), { headers: { "Content-Type": "application/zip", ...attachment(`${name}.zip`) } });
  } catch (e) {
    return errorResponse(e);
  }
}
