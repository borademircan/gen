import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { avatarImages, type User } from "@/db/schema";
import { assetView, InputError, listModels, START_IMAGE_TYPES, type AssetView } from "@/lib/generations";
import { elevenVoices } from "@/lib/providers/elevenlabs";
import { refreshSecrets } from "@/lib/secrets";
import { seenBy, type Viewer } from "@/lib/visible";

const { avatars, assets, models, users } = schema;

/** Most images an avatar can hold. */
export const MAX_AVATAR_IMAGES = 12;

const avatarInput = z.object({
  name: z.string().trim().min(1, "Give the avatar a name").max(60),
  /** The avatar's images in order; the first is the default face. */
  imageAssetIds: z.array(z.string().uuid()).max(MAX_AVATAR_IMAGES, `An avatar can have at most ${MAX_AVATAR_IMAGES} images`).optional(),
  /** Older clients send one portrait instead of a list. */
  portraitAssetId: z.string().uuid().optional(),
  characterId: z.string().uuid().nullish(),
  voiceModelId: z.string().min(1, "Pick a voice"),
  voice: z.string().min(1, "Pick a voice"),
  bio: z.string().trim().max(600).nullish(),
  tone: z.string().trim().max(200).nullish(),
  style: z.string().trim().max(300).nullish(),
});

/** Checks a create or edit request: every image must be a PNG/JPEG/WebP and the voice one the model offers. */
async function checkAvatar(raw: unknown) {
  const parsed = avatarInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const a = parsed.data;
  const imageIds = [...new Set(a.imageAssetIds ?? (a.portraitAssetId ? [a.portraitAssetId] : []))];
  if (!imageIds.length) throw new InputError("Add at least one image");
  const found = await db().select().from(assets).where(inArray(assets.id, imageIds));
  for (const id of imageIds) {
    const img = found.find((f) => f.id === id);
    if (!img || img.type !== "image" || !START_IMAGE_TYPES.includes(img.contentType)) {
      throw new InputError("Avatar images must be PNG, JPEG or WebP");
    }
  }
  const voiceModel = (await listModels("tts")).find((m) => m.id === a.voiceModelId);
  if (!voiceModel) throw new InputError("That voice model isn't available");
  const voices = voiceModel.capabilities.voices ?? [];
  if (voices.length && !voices.some((v) => v.id === a.voice)) throw new InputError("That voice isn't offered by this model");
  return {
    imageIds,
    name: a.name,
    portraitAssetId: imageIds[0],
    voiceModelId: voiceModel.id,
    voice: a.voice,
    bio: a.bio || null,
    tone: a.tone || null,
    style: a.style || null,
  };
}

const characterOf = (raw: unknown) => avatarInput.shape.characterId.safeParse((raw as { characterId?: unknown } | null)?.characterId).data ?? null;

export async function createAvatar(user: User, raw: unknown) {
  const { imageIds, ...values } = await checkAvatar(raw);
  return db().transaction(async (tx) => {
    const [row] = await tx
      .insert(avatars)
      .values({ ...values, characterId: characterOf(raw), createdBy: user.id })
      .returning();
    await tx.insert(avatarImages).values(imageIds.map((assetId, i) => ({ avatarId: row.id, assetId, sortOrder: i })));
    return row;
  });
}

/** Changes an avatar's name, images, voice and notes. Clips already made keep what they were made with. */
export async function updateAvatar(id: string, raw: unknown) {
  const { imageIds, ...values } = await checkAvatar(raw);
  return db().transaction(async (tx) => {
    const [row] = await tx.update(avatars).set(values).where(eq(avatars.id, id)).returning();
    if (!row) throw new InputError("Avatar not found");
    await tx.delete(avatarImages).where(eq(avatarImages.avatarId, id));
    await tx.insert(avatarImages).values(imageIds.map((assetId, i) => ({ avatarId: id, assetId, sortOrder: i })));
    return row;
  });
}

export type AvatarView = {
  id: string;
  name: string;
  bio: string | null;
  tone: string | null;
  style: string | null;
  /** The default (first) image. */
  portrait: AssetView;
  /** All of the avatar's images, in order; the first is the portrait. */
  images: AssetView[];
  voiceModelId: string;
  voiceModelName: string;
  voice: string;
  voiceLabel: string;
  createdBy: string;
  createdByEmail: string;
  /** In its creator's Private view: only they see it. */
  isPrivate: boolean;
  /** This person made it, so they can make it private. */
  mine: boolean;
  createdAt: Date;
};

/** The avatars this person may see (all, or one). */
export async function listAvatars(viewer: Viewer, id?: string): Promise<AvatarView[]> {
  const q = db()
    .select({ a: avatars, portrait: assets, modelName: models.name, provider: models.provider, caps: models.capabilities, email: users.email })
    .from(avatars)
    .innerJoin(assets, eq(assets.id, avatars.portraitAssetId))
    .innerJoin(models, eq(models.id, avatars.voiceModelId))
    .innerJoin(users, eq(users.id, avatars.createdBy));
  const rows = await q.where(and(id ? eq(avatars.id, id) : undefined, seenBy(avatars.privateTo, viewer))).orderBy(asc(avatars.name));
  const imageRows = rows.length
    ? await db()
        .select({ avatarId: avatarImages.avatarId, asset: assets })
        .from(avatarImages)
        .innerJoin(assets, eq(assets.id, avatarImages.assetId))
        .where(inArray(avatarImages.avatarId, rows.map((r) => r.a.id)))
        .orderBy(asc(avatarImages.sortOrder))
    : [];
  // ElevenLabs voices live on the account, so their names come from there.
  let live: { id: string; label: string }[] = [];
  if (rows.some((r) => r.provider === "elevenlabs")) {
    await refreshSecrets();
    live = await elevenVoices();
  }
  return rows.map(({ a, portrait, modelName, provider, caps, email }) => ({
    id: a.id,
    name: a.name,
    bio: a.bio,
    tone: a.tone,
    style: a.style,
    portrait: assetView(portrait),
    images: imagesOf(portrait, imageRows.filter((r) => r.avatarId === a.id).map((r) => r.asset)),
    voiceModelId: a.voiceModelId,
    voiceModelName: modelName,
    voice: a.voice,
    voiceLabel: (provider === "elevenlabs" ? live : (caps.voices ?? [])).find((v) => v.id === a.voice)?.label ?? a.voice,
    createdBy: a.createdBy,
    createdByEmail: email,
    isPrivate: Boolean(a.privateTo),
    mine: a.createdBy === viewer.id,
    createdAt: a.createdAt,
  }));
}

/** The portrait first, then the avatar's other images (an avatar saved before images existed has only its portrait). */
function imagesOf(portrait: typeof assets.$inferSelect, list: (typeof assets.$inferSelect)[]): AssetView[] {
  return [portrait, ...list.filter((x) => x.id !== portrait.id)].map(assetView);
}

export async function getAvatar(viewer: Viewer, id: string): Promise<AvatarView | null> {
  if (!z.string().uuid().safeParse(id).success) return null;
  return (await listAvatars(viewer, id))[0] ?? null;
}

/** Removes the avatar; clips already made with it stay in the library. */
export async function deleteAvatar(id: string) {
  await db().delete(avatars).where(eq(avatars.id, id));
}
