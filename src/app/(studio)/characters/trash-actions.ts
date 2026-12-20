"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { deleteTrashedCharacter, restoreCharacter } from "@/lib/characters";

export async function restoreCharacterAction(formData: FormData) {
  await requireUser();
  await restoreCharacter(String(formData.get("id") ?? ""));
  revalidatePath("/characters");
}

export async function deleteForeverAction(formData: FormData) {
  await requireUser();
  await deleteTrashedCharacter(String(formData.get("id") ?? ""));
  revalidatePath("/characters");
}
