import { and, asc, count, eq } from "drizzle-orm";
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
    .select({ id: folders.id, name: folders.name })
    .from(folderGenerations)
    .innerJoin(folders, eq(folders.id, folderGenerations.folderId))
    .where(eq(folderGenerations.generationId, generationId))
    .orderBy(asc(folders.name));
}

export async function createFolder(user: User, rawName: string) {
  const name = rawName.trim();
  if (!name || name.length > 80) throw new InputError("Folder names need 1–80 characters");
  const [f] = await db().insert(folders).values({ name, createdBy: user.id }).returning();
  return f;
}

const uuid = z.string().uuid();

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
