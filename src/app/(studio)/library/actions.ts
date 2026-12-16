"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { addToFolder, removeFromFolder } from "@/lib/folders";

export async function addToFolderAction(formData: FormData) {
  const user = await requireUser();
  const generationId = String(formData.get("generationId") ?? "");
  await addToFolder(user, String(formData.get("folderId") ?? ""), generationId);
  revalidatePath(`/library/${generationId}`);
  revalidatePath("/");
}

export async function removeFromFolderAction(formData: FormData) {
  await requireUser();
  const generationId = String(formData.get("generationId") ?? "");
  await removeFromFolder(String(formData.get("folderId") ?? ""), generationId);
  revalidatePath(`/library/${generationId}`);
  revalidatePath("/");
}
