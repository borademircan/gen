import { and, eq, inArray, isNull, like } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { InputError, setPrivate } from "@/lib/generations";
import { PRIVATE_KINDS, type PrivateKind } from "@/lib/private-shared";

// Private items: private_to holds the person's id, and nobody else sees the item anywhere. A private
// item also leaves All work and shows in its owner's Private view instead. What's made from a private
// item (a design's export, a video's render, a board's runs…) starts private too: see
// reserveAndCreateGeneration in lib/budget.

const { assets, characterImages, characters } = schema;

/** The kinds that are one row in a table of their own, and the column that says who made it. */
const OWNED = {
  design: { table: schema.designs, owner: schema.designs.userId },
  studio: { table: schema.studioProjects, owner: schema.studioProjects.userId },
  three: { table: schema.threePages, owner: schema.threePages.userId },
  page: { table: schema.webPages, owner: schema.webPages.userId },
  board: { table: schema.canvases, owner: schema.canvases.userId },
  character: { table: schema.characters, owner: schema.characters.createdBy },
  avatar: { table: schema.avatars, owner: schema.avatars.createdBy },
} as const;

const itemsInput = z.object({
  items: z
    .array(z.object({ kind: z.enum(PRIVATE_KINDS), id: z.string().uuid() }))
    .min(1)
    .max(200),
  private: z.boolean(),
});

/**
 * Moves items to the person's Private view (`private: true`) or back out of it. Only their own items:
 * the ones they made or uploaded. (Library results follow setPrivate's rule.) Returns how many moved.
 */
export async function setPrivateItems(user: User, raw: unknown): Promise<number> {
  const p = itemsInput.safeParse(raw);
  if (!p.success) throw new InputError("Pick at least one item");
  const byKind = new Map<PrivateKind, string[]>();
  for (const { kind, id } of p.data.items) byKind.set(kind, [...(byKind.get(kind) ?? []), id]);
  let moved = 0;
  for (const [kind, ids] of byKind) moved += await move(user, kind, ids, p.data.private);
  return moved;
}

async function move(user: User, kind: PrivateKind, ids: string[], makePrivate: boolean): Promise<number> {
  if (kind === "generation") return setPrivate(user, { ids, private: makePrivate });
  const privateTo = makePrivate ? user.id : null;
  if (kind === "upload") {
    // Only pictures from the Uploads view: not results, masks or character photos.
    const rows = await db()
      .update(assets)
      .set({ privateTo })
      .where(and(inArray(assets.id, ids), eq(assets.uploadedBy, user.id), isNull(assets.generationId), like(assets.storageKey, "uploads/%")))
      .returning({ id: assets.id });
    return rows.length;
  }
  const { table, owner } = OWNED[kind];
  return db().transaction(async (tx) => {
    const rows = await tx
      .update(table)
      .set({ privateTo })
      .where(and(inArray(table.id, ids), eq(owner, user.id)))
      .returning({ id: table.id });
    if (kind === "character" && rows.length) {
      // Its reference photos are assets of their own, which the media pickers list.
      const photos = tx
        .select({ id: characterImages.assetId })
        .from(characterImages)
        .innerJoin(characters, eq(characters.id, characterImages.characterId))
        .where(inArray(characters.id, rows.map((r) => r.id)));
      await tx.update(assets).set({ privateTo }).where(inArray(assets.id, photos));
    }
    return rows.length;
  });
}
