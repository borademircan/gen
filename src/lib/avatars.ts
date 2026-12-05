import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { assetView, InputError, listModels, START_IMAGE_TYPES, type AssetView } from "@/lib/generations";
import { elevenVoices } from "@/lib/providers/elevenlabs";
import { refreshSecrets } from "@/lib/secrets";

const { avatars, assets, models, users } = schema;

const avatarInput = z.object({
  name: z.string().trim().min(1, "Give the avatar a name").max(60),
  portraitAssetId: z.string().uuid({ message: "Pick a portrait" }),
  characterId: z.string().uuid().nullish(),
  voiceModelId: z.string().min(1, "Pick a voice"),
  voice: z.string().min(1, "Pick a voice"),
  bio: z.string().trim().max(600).nullish(),
  tone: z.string().trim().max(200).nullish(),
  style: z.string().trim().max(300).nullish(),
});

/** Checks a create or edit request: the portrait must be an image and the voice one the model offers. */
async function checkAvatar(raw: unknown) {
  const parsed = avatarInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const a = parsed.data;
  const [portrait] = await db().select().from(assets).where(eq(assets.id, a.portraitAssetId));
  if (!portrait || portrait.type !== "image" || !START_IMAGE_TYPES.includes(portrait.contentType)) {
    throw new InputError("The portrait must be a PNG, JPEG or WebP image");
  }
  const voiceModel = (await listModels("tts")).find((m) => m.id === a.voiceModelId);
  if (!voiceModel) throw new InputError("That voice model isn't available");
  const voices = voiceModel.capabilities.voices ?? [];
  if (voices.length && !voices.some((v) => v.id === a.voice)) throw new InputError("That voice isn't offered by this model");
  return {
    name: a.name,
    portraitAssetId: portrait.id,
    voiceModelId: voiceModel.id,
    voice: a.voice,
    bio: a.bio || null,
    tone: a.tone || null,
    style: a.style || null,
  };
}

const characterOf = (raw: unknown) => avatarInput.shape.characterId.safeParse((raw as { characterId?: unknown } | null)?.characterId).data ?? null;

export async function createAvatar(user: User, raw: unknown) {
  const values = await checkAvatar(raw);
  const [row] = await db()
    .insert(avatars)
    .values({ ...values, characterId: characterOf(raw), createdBy: user.id })
    .returning();
  return row;
}

/** Changes an avatar's name, portrait, voice and notes. Clips already made keep what they were made with. */
export async function updateAvatar(id: string, raw: unknown) {
  const values = await checkAvatar(raw);
  const [row] = await db().update(avatars).set(values).where(eq(avatars.id, id)).returning();
  if (!row) throw new InputError("Avatar not found");
  return row;
}

export type AvatarView = {
  id: string;
  name: string;
  bio: string | null;
  tone: string | null;
  style: string | null;
  portrait: AssetView;
  voiceModelId: string;
  voiceModelName: string;
  voice: string;
  voiceLabel: string;
  createdBy: string;
  createdByEmail: string;
};

export async function listAvatars(id?: string): Promise<AvatarView[]> {
  const q = db()
    .select({ a: avatars, portrait: assets, modelName: models.name, provider: models.provider, caps: models.capabilities, email: users.email })
    .from(avatars)
    .innerJoin(assets, eq(assets.id, avatars.portraitAssetId))
    .innerJoin(models, eq(models.id, avatars.voiceModelId))
    .innerJoin(users, eq(users.id, avatars.createdBy));
  const rows = await (id ? q.where(eq(avatars.id, id)) : q).orderBy(asc(avatars.name));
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
    voiceModelId: a.voiceModelId,
    voiceModelName: modelName,
    voice: a.voice,
    voiceLabel: (provider === "elevenlabs" ? live : (caps.voices ?? [])).find((v) => v.id === a.voice)?.label ?? a.voice,
    createdBy: a.createdBy,
    createdByEmail: email,
  }));
}

export async function getAvatar(id: string): Promise<AvatarView | null> {
  if (!z.string().uuid().safeParse(id).success) return null;
  return (await listAvatars(id))[0] ?? null;
}

/** Removes the avatar; clips already made with it stay in the library. */
export async function deleteAvatar(id: string) {
  await db().delete(avatars).where(eq(avatars.id, id));
}
