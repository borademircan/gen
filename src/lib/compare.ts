import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { InputError } from "@/lib/generations";
import { publicUrl } from "@/lib/storage";
import { seenBy } from "@/lib/visible";

// The compare list: images and videos to look at side by side on /compare. One list per person,
// changed from the Add to compare buttons or by the assistant.

export const MAX_COMPARE = 24;

export type CompareEntry = {
  assetId: string;
  url: string;
  type: "image" | "video";
  width: number;
  height: number;
  label: string;
  generationId: string | null;
};

const { compareItems, assets, generations } = schema;

/** Assets the person may see: uploads, shared results and their own private ones. */
export const visible = (user: User) => and(or(isNull(assets.generationId), seenBy(generations.privateTo, user)), seenBy(assets.privateTo, user));

export async function listCompare(user: User): Promise<CompareEntry[]> {
  const rows = await db()
    .select({ assetId: assets.id, storageKey: assets.storageKey, type: assets.type, width: assets.width, height: assets.height, label: compareItems.label, generationId: assets.generationId })
    .from(compareItems)
    .innerJoin(assets, eq(assets.id, compareItems.assetId))
    .leftJoin(generations, eq(generations.id, assets.generationId))
    .where(and(eq(compareItems.userId, user.id), visible(user)))
    .orderBy(asc(compareItems.createdAt));
  return rows.map((r) => ({
    assetId: r.assetId,
    url: publicUrl(r.storageKey),
    type: r.type === "video" ? "video" : "image",
    width: r.width ?? 1,
    height: r.height ?? 1,
    label: r.label,
    generationId: r.generationId,
  }));
}

const shortName = (s: string) => s.trim().replace(/\s+/g, " ").slice(0, 48) || "Untitled";

const addInput = z.object({
  assetIds: z.array(z.string().uuid()).max(MAX_COMPARE).default([]),
  generationIds: z.array(z.string().uuid()).max(MAX_COMPARE).default([]),
  /** Names for assets, by asset id (otherwise the result's prompt). */
  labels: z.record(z.string(), z.string().max(80)).default({}),
});

/** Adds images and videos (by asset id, or every image and video of a result) to the end of the list. Returns how many were added. */
export async function addToCompare(user: User, raw: unknown): Promise<{ added: number; total: number }> {
  const p = addInput.safeParse(raw);
  if (!p.success || (p.data.assetIds.length === 0 && p.data.generationIds.length === 0)) throw new InputError("Pick at least one image or video");
  const { assetIds, generationIds, labels } = p.data;
  const picked = [
    assetIds.length ? inArray(assets.id, assetIds) : undefined,
    generationIds.length ? inArray(assets.generationId, generationIds) : undefined,
  ].filter((c) => c !== undefined);
  const found = await db()
    .select({ id: assets.id, generationId: assets.generationId, inputs: generations.inputs, createdAt: assets.createdAt })
    .from(assets)
    .leftJoin(generations, eq(generations.id, assets.generationId))
    .where(and(or(...picked), inArray(assets.type, ["image", "video"]), visible(user)))
    .orderBy(asc(assets.createdAt));
  const have = await listCompare(user);
  const fresh = found.filter((a) => !have.some((h) => h.assetId === a.id));
  if (have.length + fresh.length > MAX_COMPARE) throw new InputError(`The compare list holds ${MAX_COMPARE}; it has ${have.length}. Take some out first.`);
  if (fresh.length === 0) return { added: 0, total: have.length };
  // Several from one result get numbers.
  const perResult = new Map<string, number>();
  for (const a of found) if (a.generationId) perResult.set(a.generationId, (perResult.get(a.generationId) ?? 0) + 1);
  const seen = new Map<string, number>();
  const now = Date.now();
  await db()
    .insert(compareItems)
    .values(
      fresh.map((a, n) => {
        let label = labels[a.id]?.trim();
        if (!label) {
          label = shortName(typeof a.inputs?.prompt === "string" ? a.inputs.prompt : a.generationId ? "Untitled" : "Upload");
          if (a.generationId && (perResult.get(a.generationId) ?? 0) > 1) {
            const k = (seen.get(a.generationId) ?? 0) + 1;
            seen.set(a.generationId, k);
            label = `${label} (${k})`;
          }
        }
        // Keep the order they were picked in.
        return { userId: user.id, assetId: a.id, label, createdAt: new Date(now + n) };
      }),
    )
    .onConflictDoNothing();
  return { added: fresh.length, total: have.length + fresh.length };
}

const removeInput = z.object({
  assetIds: z.array(z.string().uuid()).max(200).default([]),
  generationIds: z.array(z.string().uuid()).max(200).default([]),
  all: z.boolean().default(false),
});

/** Takes images and videos off the list (they stay in the library), or empties it with all. Returns how many were taken off. */
export async function removeFromCompare(user: User, raw: unknown): Promise<number> {
  const p = removeInput.safeParse(raw);
  if (!p.success) throw new InputError("Say which to take out");
  const { assetIds, generationIds, all } = p.data;
  let ids = assetIds;
  if (generationIds.length) {
    const rows = await db().select({ id: assets.id }).from(assets).where(inArray(assets.generationId, generationIds));
    ids = [...ids, ...rows.map((r) => r.id)];
  }
  if (!all && ids.length === 0) throw new InputError("Say which to take out");
  const gone = await db()
    .delete(compareItems)
    .where(and(eq(compareItems.userId, user.id), all ? undefined : inArray(compareItems.assetId, ids)))
    .returning({ id: compareItems.assetId });
  return gone.length;
}
