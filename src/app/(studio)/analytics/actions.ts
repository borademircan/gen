"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { InputError } from "@/lib/generations";
import { importLinkedIn } from "@/lib/social/stats";

export type ImportState = { ok?: string; error?: string };

export async function importLinkedInAction(_prev: ImportState, form: FormData): Promise<ImportState> {
  const user = await requireUser();
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Pick the file you exported from LinkedIn" };
  try {
    const r = await importLinkedIn(user.id, new Uint8Array(await file.arrayBuffer()));
    revalidatePath("/analytics");
    return { ok: `Saved ${r.days} days (${r.from} to ${r.to}) and ${r.posts} posts` };
  } catch (e) {
    if (e instanceof InputError) return { error: e.message };
    throw e;
  }
}
