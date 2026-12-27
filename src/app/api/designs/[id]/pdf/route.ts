import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { designExportPdf } from "@/lib/design";

// GET: the design's newest export as one PDF, a page per design page (a LinkedIn document carousel).
export async function GET(_req: Request, ctx: RouteContext<"/api/designs/[id]/pdf">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const made = await designExportPdf(user, (await ctx.params).id);
    if (!made) return NextResponse.json({ error: "Export the design first: the PDF is made from its PNGs" }, { status: 404 });
    const file = `${made.name.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "design"}.pdf`;
    return new NextResponse(new Uint8Array(made.pdf), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${file.replace(/"/g, "")}"; filename*=UTF-8''${encodeURIComponent(file)}`,
        "cache-control": "private, no-store",
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
