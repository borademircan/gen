import { and, asc, count, eq, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { InputError } from "@/lib/generations";

const { folders, folderGenerations } = schema;


export async function listFolders() {
  return db()
    .select({ id: folders.id, name: folders.name, items: count(folderGenerations.generationId) })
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

/** Every project with its folders, by name. */
export async function listProjects(): Promise<ProjectNode[]> {
  const rows = await db()
    .select({ id: folders.id, name: folders.name, parentId: folders.parentId, items: count(folderGenerations.generationId) })
    .from(folders)
    .leftJoin(folderGenerations, eq(folderGenerations.folderId, folders.id))
    .groupBy(folders.id)
    .orderBy(asc(folders.name));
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
