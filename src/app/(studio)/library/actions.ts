"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { addToFolder, createFolder, removeFromFolder } from "@/lib/folders";
import { InputError } from "@/lib/generations";

export async function createFolderAction(formData: FormData) {
  const user = await requireUser();
  let id: string;
  try {
    id = (await createFolder(user, String(formData.get("name") ?? ""))).id;
  } catch (e) {
    if (e instanceof InputError) redirect(`/library?error=${encodeURIComponent(e.message)}`);
    throw e;
  }
  revalidatePath("/library");
  redirect(`/library?folder=${id}`);
}

export async function addToFolderAction(formData: FormData) {
  const user = await requireUser();
  const generationId = String(formData.get("generationId") ?? "");
  await addToFolder(user, String(formData.get("folderId") ?? ""), generationId);
  revalidatePath(`/library/${generationId}`);
  revalidatePath("/library");
}

export async function removeFromFolderAction(formData: FormData) {
  await requireUser();
  const generationId = String(formData.get("generationId") ?? "");
  await removeFromFolder(String(formData.get("folderId") ?? ""), generationId);
  revalidatePath(`/library/${generationId}`);
  revalidatePath("/library");
}
