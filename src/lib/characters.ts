import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { Character, User } from "@/db/schema";
import { assetView, InputError, type AssetView } from "@/lib/generations";
import type { StartImage } from "@/lib/providers/types";
import { deleteObject, putObject, readObject } from "@/lib/storage";
import { imageDimensions, MAX_UPLOAD_BYTES, sniffImage } from "@/lib/uploads";
import { seenBy, type Viewer } from "@/lib/visible";

const { characters, characterImages, assets, users, generations } = schema;

export const MIN_PHOTOS = 3;
export const MAX_PHOTOS = 20;
/** Training a LoRA needs more variety than reference images do. */
export const MIN_TRAINING_PHOTOS = 10;
export const MIN_PHOTO_SIDE = 512;

export type CheckedPhoto = { data: Buffer; ext: string; contentType: string; width: number; height: number };

/**
 * Checks reference photos before anything is stored: 3–10 photos, PNG/JPEG/WebP (by file
 * header), at most 20 MB, shortest side at least 512 px, and no exact duplicates.
 * Face detection is not done yet; the creator is asked to use clear photos of one person.
 */
export async function validateReferencePhotos(
  files: File[],
  opts: { min?: number; max?: number; existingHashes?: Set<string> } = {},
): Promise<CheckedPhoto[]> {
  const min = opts.min ?? MIN_PHOTOS;
  const max = opts.max ?? MAX_PHOTOS;
  if (files.length < min || files.length > max) {
    throw new InputError(min === max ? `Add ${min} photos` : `Add ${min}–${max} photos (you added ${files.length})`);
  }
  const seen = new Set<string>(opts.existingHashes);
  const out: CheckedPhoto[] = [];
  for (const [i, file] of files.entries()) {
    const n = i + 1;
    if (file.size > MAX_UPLOAD_BYTES) throw new InputError(`Photo ${n} is over 20 MB`);
    const data = Buffer.from(await file.arrayBuffer());
    const kind = sniffImage(data);
    if (!kind) throw new InputError(`Photo ${n} isn't a PNG, JPEG or WebP image`);
    const dims = imageDimensions(data, kind.contentType);
    if (!dims) throw new InputError(`Couldn't read the size of photo ${n}`);
    if (Math.min(dims.width, dims.height) < MIN_PHOTO_SIDE) {
      throw new InputError(`Photo ${n} is too small (${dims.width}×${dims.height}). Use at least ${MIN_PHOTO_SIDE} px on the short side`);
    }
    const hash = createHash("sha256").update(data).digest("hex");
    if (seen.has(hash)) throw new InputError(`Photo ${n} is a duplicate of a photo already added`);
    seen.add(hash);
    out.push({ data, ...kind, ...dims });
  }
  return out;
}

const characterInput = z.object({
  name: z.string().trim().min(1, "Give the character a name").max(60, "Names can be at most 60 characters"),
  description: z.string().trim().max(300, "Keep the description under 300 characters").optional(),
  consent: z.literal(true, { error: "Confirm you have permission to use these photos" }),
});

export async function createCharacter(
  user: User,
  raw: { name: unknown; description: unknown; consent: unknown },
  files: File[],
): Promise<Character> {
  const parsed = characterInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const photos = await validateReferencePhotos(files);

  const [character] = await db()
    .insert(characters)
    .values({
      name: parsed.data.name,
      description: parsed.data.description || null,
      createdBy: user.id,
      consentConfirmedAt: new Date(),
    })
    .returning();

  try {
    for (const [i, p] of photos.entries()) {
      const key = `characters/${character.id}/${i}.${p.ext}`;
      await putObject(key, p.data, p.contentType);
      const [asset] = await db()
        .insert(assets)
        .values({ uploadedBy: user.id, type: "image", storageKey: key, contentType: p.contentType, width: p.width, height: p.height })
        .returning();
      await db().insert(characterImages).values({ characterId: character.id, assetId: asset.id, sortOrder: i });
    }
  } catch (e) {
    await deleteCharacter(character.id); // don't leave a half-made character behind
    throw e;
  }
  return character;
}

/** Adds photos to an existing character (up to 20 in total; no duplicates of ones it has). */
export async function addPhotos(user: User, characterId: string, files: File[]) {
  const c = await getCharacter(user, characterId);
  if (!c) throw new InputError("Character not found");
  const room = MAX_PHOTOS - c.photos.length;
  if (room <= 0) throw new InputError(`${c.name} already has ${MAX_PHOTOS} photos`);
  const existing = await db()
    .select({ key: assets.storageKey })
    .from(characterImages)
    .innerJoin(assets, eq(assets.id, characterImages.assetId))
    .where(eq(characterImages.characterId, characterId));
  const existingHashes = new Set(
    await Promise.all(existing.map(async (e) => createHash("sha256").update(await readObject(e.key)).digest("hex"))),
  );
  const photos = await validateReferencePhotos(files, { min: 1, max: room, existingHashes });
  const [{ next }] = await db()
    .select({ next: sql<number>`coalesce(max(${characterImages.sortOrder}), -1) + 1` })
    .from(characterImages)
    .where(eq(characterImages.characterId, characterId));
  for (const [i, p] of photos.entries()) {
    const n = Number(next) + i;
    const key = `characters/${characterId}/${n}-${Date.now()}.${p.ext}`;
    await putObject(key, p.data, p.contentType);
    const [asset] = await db()
      .insert(assets)
      .values({ uploadedBy: user.id, type: "image", storageKey: key, contentType: p.contentType, width: p.width, height: p.height, privateTo: c.privateTo })
      .returning();
    await db().insert(characterImages).values({ characterId, assetId: asset.id, sortOrder: n });
  }
  return photos.length;
}

export type CharacterSummary = {
  id: string;
  name: string;
  description: string | null;
  createdByEmail: string;
  photoCount: number;
  cover: AssetView | null;
  hasLora: boolean;
  /** BytePlus real-human asset ids, so Seedance can use this character. */
  seedanceAssets: number;
  /** In its creator's Private view: only they see it. */
  isPrivate: boolean;
  /** This person made it, so they can make it private. */
  mine: boolean;
  createdAt: Date;
};

/** Characters this person may see that are in use, or (trashed) in the trash, newest deleted first. */
export async function listCharacters(viewer: Viewer, opts: { trashed?: boolean } = {}): Promise<CharacterSummary[]> {
  const rows = await db()
    .select({ c: characters, email: users.email })
    .from(characters)
    .innerJoin(users, eq(users.id, characters.createdBy))
    .where(and(opts.trashed ? isNotNull(characters.archivedAt) : isNull(characters.archivedAt), seenBy(characters.privateTo, viewer)))
    .orderBy(opts.trashed ? desc(characters.archivedAt) : asc(characters.name));
  if (rows.length === 0) return [];
  const imgs = await db()
    .select({ characterId: characterImages.characterId, sortOrder: characterImages.sortOrder, asset: assets })
    .from(characterImages)
    .innerJoin(assets, eq(assets.id, characterImages.assetId))
    .where(inArray(characterImages.characterId, rows.map((r) => r.c.id)))
    .orderBy(asc(characterImages.sortOrder));
  return rows.map(({ c, email }) => {
    const mine = imgs.filter((x) => x.characterId === c.id);
    return {
      id: c.id,
      name: c.name,
      description: c.description,
      createdByEmail: email,
      photoCount: mine.length,
      cover: mine[0] ? assetView(mine[0].asset) : null,
      hasLora: Boolean(c.loraUrl),
      seedanceAssets: c.seedanceAssetIds.length,
      isPrivate: Boolean(c.privateTo),
      mine: c.createdBy === viewer.id,
      createdAt: c.createdAt,
    };
  });
}

/** One character, unless it's someone else's private one. */
export async function getCharacter(viewer: Viewer, id: string) {
  if (!z.string().uuid().safeParse(id).success) return null;
  const [row] = await db()
    .select({ c: characters, email: users.email })
    .from(characters)
    .innerJoin(users, eq(users.id, characters.createdBy))
    .where(and(eq(characters.id, id), isNull(characters.archivedAt), seenBy(characters.privateTo, viewer)));
  if (!row) return null;
  const imgs = await db()
    .select({ asset: assets })
    .from(characterImages)
    .innerJoin(assets, eq(assets.id, characterImages.assetId))
    .where(eq(characterImages.characterId, id))
    .orderBy(asc(characterImages.sortOrder));
  return { ...row.c, createdByEmail: row.email, photos: imgs.map((i) => assetView(i.asset)) };
}

/** Ids of generations made with this character that this person may see, newest first. */
export async function generationIdsForCharacter(viewer: Viewer, id: string, limit = 24): Promise<string[]> {
  const rows = await db()
    .select({ id: generations.id })
    .from(generations)
    .where(and(sql`${generations.inputs}->>'characterId' = ${id}`, seenBy(generations.privateTo, viewer)))
    .orderBy(desc(generations.createdAt))
    .limit(limit);
  return rows.map((r) => r.id);
}

/**
 * Moves a character to the trash: hidden from every list and picker, and can't be used, until it's
 * restored. Nothing is deleted. (archivedAt marks it.)
 */
export async function trashCharacter(id: string): Promise<boolean> {
  const rows = await db()
    .update(characters)
    .set({ archivedAt: new Date() })
    .where(and(eq(characters.id, id), isNull(characters.archivedAt)))
    .returning({ id: characters.id });
  return rows.length > 0;
}

export async function restoreCharacter(viewer: Viewer, id: string): Promise<boolean> {
  if (!z.string().uuid().safeParse(id).success) return false;
  const rows = await db()
    .update(characters)
    .set({ archivedAt: null })
    .where(and(eq(characters.id, id), isNotNull(characters.archivedAt), seenBy(characters.privateTo, viewer)))
    .returning({ id: characters.id });
  return rows.length > 0;
}

/** Deletes a character from the trash for good (only one that's in the trash). */
export async function deleteTrashedCharacter(viewer: Viewer, id: string): Promise<boolean> {
  if (!z.string().uuid().safeParse(id).success) return false;
  const [c] = await db().select({ id: characters.id }).from(characters).where(and(eq(characters.id, id), isNotNull(characters.archivedAt), seenBy(characters.privateTo, viewer)));
  if (!c) return false;
  await deleteCharacter(id);
  return true;
}

/**
 * Deletes the character and its reference photos (rows and files), for good. Images and videos already
 * made with it stay in the library.
 */
export async function deleteCharacter(id: string) {
  const [c] = await db().select({ lora: characters.loraStorageKey }).from(characters).where(eq(characters.id, id));
  if (c?.lora) await deleteObject(c.lora); // trained weights are a likeness of the person too
  const imgs = await db()
    .select({ assetId: assets.id, key: assets.storageKey })
    .from(characterImages)
    .innerJoin(assets, eq(assets.id, characterImages.assetId))
    .where(eq(characterImages.characterId, id));
  await db().delete(characters).where(eq(characters.id, id)); // cascades character_images
  if (imgs.length) await db().delete(assets).where(inArray(assets.id, imgs.map((i) => i.assetId)));
  for (const i of imgs) await deleteObject(i.key);
}

/** Loads up to `max` reference photos (in the creator's order) for a provider request. */
export async function loadReferenceImages(characterId: string, max: number): Promise<StartImage[]> {
  const imgs = await db()
    .select({ key: assets.storageKey, contentType: assets.contentType })
    .from(characterImages)
    .innerJoin(assets, eq(assets.id, characterImages.assetId))
    .where(eq(characterImages.characterId, characterId))
    .orderBy(asc(characterImages.sortOrder))
    .limit(max);
  if (imgs.length === 0) throw new Error("Character has no reference photos");
  return Promise.all(imgs.map(async (i) => ({ data: await readObject(i.key), contentType: i.contentType })));
}

/** All photos as name/bytes pairs, for the training zip. */
export async function loadAllPhotos(characterId: string): Promise<{ name: string; data: Buffer }[]> {
  const imgs = await db()
    .select({ key: assets.storageKey })
    .from(characterImages)
    .innerJoin(assets, eq(assets.id, characterImages.assetId))
    .where(eq(characterImages.characterId, characterId))
    .orderBy(asc(characterImages.sortOrder));
  return Promise.all(imgs.map(async (i, n) => ({ name: `${n}.${i.key.split(".").pop()}`, data: await readObject(i.key) })));
}

/** Snapshot stored on each generation, so the record shows who it was even if edited later. */
export async function characterSnapshot(viewer: Viewer, id: string) {
  const c = await getCharacter(viewer, id);
  if (!c) throw new InputError("Character not found");
  return { characterId: c.id, characterName: c.name, characterNote: c.description ?? null };
}

/** Seedance 2.0 takes at most 9 reference images (2.5 Flash 10, 2.5 30); 9 works for all of them. */
export const MAX_SEEDANCE_ASSETS = 9;
const ASSET_ID = /^asset-[A-Za-z0-9-]{4,80}$/;

/**
 * Saves the BytePlus real-human asset ids for a character. They come from the ModelArk console
 * after the person's likeness is verified and authorized there; this app can't create them.
 */
export async function setSeedanceAssets(viewer: Viewer, id: string, raw: unknown): Promise<string[]> {
  const c = await getCharacter(viewer, id);
  if (!c) throw new InputError("Character not found");
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[\s,]+/) : null;
  if (!list) throw new InputError("Send a list of asset ids");
  const ids = [...new Set(list.map((v) => String(v).trim().replace(/^asset:\/\//, "")).filter(Boolean))];
  const bad = ids.find((v) => !ASSET_ID.test(v));
  if (bad) throw new InputError(`"${bad.slice(0, 40)}" doesn't look like a BytePlus asset id (asset-…)`);
  if (ids.length > MAX_SEEDANCE_ASSETS) throw new InputError(`Add at most ${MAX_SEEDANCE_ASSETS} asset ids`);
  await db().update(characters).set({ seedanceAssetIds: ids }).where(eq(characters.id, id));
  return ids;
}

export const SUBJECTS = ["woman", "man", "person"] as const;

/** Saves what the person is ("woman", "man", "person"); LoRA prompts name it after the trigger word. */
export async function setSubject(viewer: Viewer, id: string, raw: unknown) {
  const c = await getCharacter(viewer, id);
  if (!c) throw new InputError("Character not found");
  const subject = raw === null || raw === "" ? null : SUBJECTS.find((s) => s === raw);
  if (subject === undefined) throw new InputError(`Pick one of: ${SUBJECTS.join(", ")}`);
  await db().update(characters).set({ subject }).where(eq(characters.id, id));
  return subject;
}
