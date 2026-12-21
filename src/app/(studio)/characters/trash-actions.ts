"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { deleteTrashedCharacter, restoreCharacter } from "@/lib/characters";

export async function restoreCharacterAction(formData: FormData) {
  const user = await requireUser();
  await restoreCharacter(user, String(formData.get("id") ?? ""));
  revalidatePath("/characters");
}

export async function deleteForeverAction(formData: FormData) {
  const user = await requireUser();
  await deleteTrashedCharacter(user, String(formData.get("id") ?? ""));
  revalidatePath("/characters");
}
