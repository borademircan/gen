import { and, asc, count, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { designsByIds, type Design } from "@/lib/design";
import { InputError } from "@/lib/generations";
import { studioProjectsByIds, type StudioProject } from "@/lib/studio";

const { folders, folderGenerations, folderDesigns, folderStudioProjects, designs, studioProjects } = schema;


export async function listFolders() {
  return db()
    .select({ id: folders.id, name: folders.name, parentId: folders.parentId, items: count(folderGenerations.generationId) })
    .from(folders)
    .leftJoin(folderGenerations, eq(folderGenerations.folderId, folders.id))
    .groupBy(folders.id)
    .orderBy(asc(folders.name));
}

export async function foldersForGeneration(generationId: string) {
  return db()
    .select({ id: folders.id, name: folders.name, parentId: folders.parentId })
    .from(folderGenerations)
    .innerJoin(folders, eq(folders.id, folderGenerations.folderId))
    .where(eq(folderGenerations.generationId, generationId))
    .orderBy(asc(folders.name));
}

const uuid = z.string().uuid();

/** Home's view of a project (a top-level folder) or of a folder inside one. */
export function folderHref(f: { id: string; parentId: string | null }) {
  return f.parentId ? `/?project=${f.parentId}&folder=${f.id}` : `/?project=${f.id}`;
}

/** A project (a top-level folder) with its folders. `items` counts the project's own items and its folders'. */
export type ProjectNode = { id: string; name: string; items: number; folders: { id: string; name: string; items: number }[] };

/** Every project with its folders, by name. With `user`, counts also include that user's filed designs and Studio videos. */
export async function listProjects(user?: User): Promise<ProjectNode[]> {
  const [rows, own] = await Promise.all([
    db()
      .select({ id: folders.id, name: folders.name, parentId: folders.parentId, items: count(folderGenerations.generationId) })
      .from(folders)
      .leftJoin(folderGenerations, eq(folderGenerations.folderId, folders.id))
      .groupBy(folders.id)
      .orderBy(asc(folders.name)),
    user ? ownFiledCounts(user) : Promise.resolve(new Map<string, number>()),
  ]);
  for (const r of rows) r.items += own.get(r.id) ?? 0;
  const projects = rows
    .filter((r) => !r.parentId)
    .map((r) => ({ id: r.id, name: r.name, items: r.items, folders: [] as ProjectNode["folders"] }));
  for (const r of rows) {
    const p = r.parentId && projects.find((x) => x.id === r.parentId);
    if (p) p.folders.push({ id: r.id, name: r.name, items: r.items });
  }
  // A project's count includes what is in its folders (an item in two of them counts twice; rare).
  for (const p of projects) p.items += p.folders.reduce((n, f) => n + f.items, 0);
  return projects;
}

/** A folder and the folders inside it: what a project's view shows. */
export async function folderAndChildren(folderId: string): Promise<string[]> {
  if (!uuid.safeParse(folderId).success) return [];
  const rows = await db()
    .select({ id: folders.id })
    .from(folders)
    .where(or(eq(folders.id, folderId), eq(folders.parentId, folderId)));
  return rows.map((r) => r.id);
}

/** A new project, or with `parentId` a folder inside that project. Names are unique among siblings. */
export async function createFolder(user: User, rawName: string, parentId?: string | null) {
  const name = rawName.trim();
  if (!name || name.length > 80) throw new InputError("Enter a name first");
  if (parentId) {
    if (!uuid.safeParse(parentId).success) throw new InputError("Project not found");
    const [parent] = await db().select().from(folders).where(eq(folders.id, parentId));
    // Folders go one level deep: a project holds folders, folders hold items.
    if (!parent || parent.parentId) throw new InputError("Project not found");
  }
  const [taken] = await db()
    .select({ id: folders.id })
    .from(folders)
    .where(and(parentId ? eq(folders.parentId, parentId) : isNull(folders.parentId), sql`lower(${folders.name}) = lower(${name})`));
  if (taken) throw new InputError("That name is taken");
  const [f] = await db().insert(folders).values({ name, createdBy: user.id, parentId: parentId ?? null }).returning();
  return f;
}

export async function addToFolder(user: User, folderId: string, generationId: string) {
  if (!uuid.safeParse(folderId).success || !uuid.safeParse(generationId).success) throw new InputError("Invalid folder");
  await db().insert(folderGenerations).values({ folderId, generationId, addedBy: user.id }).onConflictDoNothing();
}

export async function removeFromFolder(folderId: string, generationId: string) {
  if (!uuid.safeParse(folderId).success || !uuid.safeParse(generationId).success) throw new InputError("Invalid folder");
  await db()
    .delete(folderGenerations)
    .where(and(eq(folderGenerations.folderId, folderId), eq(folderGenerations.generationId, generationId)));
}

/** Deletes a folder. Its items stay in the Library; only the folder and its links go. */
export async function deleteFolder(folderId: string) {
  if (!uuid.safeParse(folderId).success) throw new InputError("Folder not found");
  const gone = await db().delete(folders).where(eq(folders.id, folderId)).returning({ id: folders.id });
  if (!gone.length) throw new InputError("Folder not found");
}

// ---------- Designs and Studio videos in folders ----------

/** What can be filed: a library item (shared), or a design or Studio video (private: only their owner files or sees them). */
export type FiledKind = "generation" | "design" | "studio";

const LINKS = {
  design: { table: folderDesigns, item: folderDesigns.designId, owner: designs, ownerId: designs.id, ownerUser: designs.userId, ownerPrivate: designs.privateTo, notFound: "Design not found" },
  studio: { table: folderStudioProjects, item: folderStudioProjects.studioProjectId, owner: studioProjects, ownerId: studioProjects.id, ownerUser: studioProjects.userId, ownerPrivate: studioProjects.privateTo, notFound: "Studio video not found" },
} as const;

/** How many of the user's own designs and Studio videos each folder holds. */
async function ownFiledCounts(user: User): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  for (const kind of ["design", "studio"] as const) {
    const l = LINKS[kind];
    const rows = await db()
      .select({ folderId: l.table.folderId, n: count() })
      .from(l.table)
      .innerJoin(l.owner, eq(l.ownerId, l.item))
      .where(and(eq(l.ownerUser, user.id), isNull(l.ownerPrivate)))
      .groupBy(l.table.folderId);
    for (const r of rows) counts.set(r.folderId, (counts.get(r.folderId) ?? 0) + r.n);
  }
  return counts;
}

/** Puts one of the user's designs or Studio videos in a project or folder (`on`), or takes it out. */
export async function setFiled(user: User, folderId: string, kind: FiledKind, itemId: string, on: boolean) {
  if (kind === "generation") {
    // Library items are shared with the team, as they are on their own page.
    if (!on) return removeFromFolder(folderId, itemId);
    if (!uuid.safeParse(folderId).success) throw new InputError("Folder not found");
    const [f] = await db().select({ id: folders.id }).from(folders).where(eq(folders.id, folderId));
    if (!f) throw new InputError("Folder not found");
    return addToFolder(user, folderId, itemId);
  }
  const l = LINKS[kind];
  if (!l) throw new InputError("Unknown item");
  if (!uuid.safeParse(folderId).success) throw new InputError("Folder not found");
  if (!uuid.safeParse(itemId).success) throw new InputError(l.notFound);
  const [own] = await db().select({ id: l.ownerId }).from(l.owner).where(and(eq(l.ownerId, itemId), eq(l.ownerUser, user.id)));
  if (!own) throw new InputError(l.notFound);
  if (on) {
    const [f] = await db().select({ id: folders.id }).from(folders).where(eq(folders.id, folderId));
    if (!f) throw new InputError("Folder not found");
    const values = kind === "design" ? { folderId, designId: itemId, addedBy: user.id } : { folderId, studioProjectId: itemId, addedBy: user.id };
    await db().insert(l.table).values(values as never).onConflictDoNothing();
  } else {
    await db().delete(l.table).where(and(eq(l.table.folderId, folderId), eq(l.item, itemId)));
  }
}

/** For each of these items, the ids of the projects and folders it is in. */
export async function filedFolders(kind: FiledKind, itemIds: string[]): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  if (!itemIds.length) return out;
  const rows =
    kind === "generation"
      ? await db().select({ folderId: folderGenerations.folderId, itemId: folderGenerations.generationId }).from(folderGenerations).where(inArray(folderGenerations.generationId, itemIds))
      : await db().select({ folderId: LINKS[kind].table.folderId, itemId: LINKS[kind].item }).from(LINKS[kind].table).where(inArray(LINKS[kind].item, itemIds));
  for (const r of rows) (out[r.itemId] ??= []).push(r.folderId);
  return out;
}

/** The user's designs and Studio videos in these folders (a project's view passes the project and its folders). */
export async function filedIn(user: User, folderIds: string[]): Promise<{ designs: Design[]; studio: StudioProject[] }> {
  if (!folderIds.length) return { designs: [], studio: [] };
  const [d, st] = await Promise.all([
    db().selectDistinct({ id: folderDesigns.designId }).from(folderDesigns).where(inArray(folderDesigns.folderId, folderIds)),
    db().selectDistinct({ id: folderStudioProjects.studioProjectId }).from(folderStudioProjects).where(inArray(folderStudioProjects.folderId, folderIds)),
  ]);
  const [ds, ss] = await Promise.all([
    designsByIds(user, d.map((r) => r.id)),
    studioProjectsByIds(user, st.map((r) => r.id)),
  ]);
  // Private ones show only in Private, like private results.
  return { designs: ds.filter((x) => !x.isPrivate), studio: ss.filter((x) => !x.isPrivate) };
}
