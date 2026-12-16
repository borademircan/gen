import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db, schema } from "@/db";
import { requireUser } from "@/lib/auth";
import { folderHref } from "@/lib/folders";

function one(v: string | string[] | undefined) {
  return typeof v === "string" && v ? v : undefined;
}

/** The Library page is gone: Home shows the same things. Old links land on the matching Home view. */
export default async function LibraryPage({ searchParams }: PageProps<"/library">) {
  await requireUser();
  const sp = await searchParams;
  const folder = one(sp.folder);
  let href = "/";
  if (one(sp.private) === "1") href = "/?view=private";
  else if (one(sp.uploads) === "1") href = "/?view=uploads";
  else if (folder && z.string().uuid().safeParse(folder).success) {
    const [f] = await db().select({ id: schema.folders.id, parentId: schema.folders.parentId }).from(schema.folders).where(eq(schema.folders.id, folder));
    if (f) href = folderHref(f);
  }
  // Search and filters carry over (Home calls the kind filter "type").
  const keep = new URLSearchParams();
  for (const k of ["q", "model", "status", "range"]) if (one(sp[k])) keep.set(k, one(sp[k])!);
  if (one(sp.kind)) keep.set("type", one(sp.kind)!);
  const extra = keep.toString();
  redirect(extra ? `${href}${href.includes("?") ? "&" : "?"}${extra}` : href);
}
