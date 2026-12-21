import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Model, User } from "@/db/schema";
import { reserveAndCreateGeneration } from "@/lib/budget";
import { getCharacter, MIN_TRAINING_PHOTOS } from "@/lib/characters";
import { enqueueOrRelease, InputError, listModels } from "@/lib/generations";
import { MICROS } from "@/lib/pricing";

const { generations } = schema;

/** The LoRA training model: the first configured one by sort order (the portrait trainer on fal). */
export async function trainingModel(): Promise<Model | null> {
  const models = await listModels("train");
  return models[0] ?? null;
}

export function trainingCostMicros(model: Model, steps: number): number {
  if (model.pricing.unit !== "step") throw new Error(`${model.name} isn't priced per step`);
  return Math.round(steps * model.pricing.usd * MICROS);
}

/** A rare token the model learns to associate with the person, e.g. "mgfmaya7k". */
export function makeTriggerWord(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 10) || "person";
  return `mgf${slug}${randomBytes(2).toString("hex").slice(0, 3)}`;
}

/** Starts LoRA training for a character (~$2–6). Its cost is recorded in the spend ledger like everything else. */
export async function startTraining(user: User, characterId: string, steps: number) {
  const c = await getCharacter(user, characterId);
  if (!c) throw new InputError("Character not found");
  if (c.photos.length < MIN_TRAINING_PHOTOS) {
    throw new InputError(`Training needs at least ${MIN_TRAINING_PHOTOS} photos; ${c.name} has ${c.photos.length}. Add more first.`);
  }
  const [running] = await db()
    .select({ id: generations.id })
    .from(generations)
    .where(
      and(
        eq(generations.kind, "train"),
        inArray(generations.status, ["queued", "running", "finalizing"]),
        sql`${generations.inputs}->>'characterId' = ${characterId}`,
      ),
    );
  if (running) throw new InputError(`${c.name} is already training`);

  const model = await trainingModel();
  if (!model) throw new InputError("No training model is set up. Add a fal API key on the Keys page.");
  if (!(model.capabilities.trainingSteps ?? []).includes(steps)) throw new InputError("Pick one of the offered step counts");

  const gen = await reserveAndCreateGeneration({
    userId: user.id,
    model,
    kind: "train",
    inputs: {
      characterId,
      characterName: c.name,
      steps,
      // Keep the same trigger word when retraining, so prompts keep working.
      triggerWord: c.triggerWord ?? makeTriggerWord(c.name),
      photoCount: c.photos.length,
    },
    estCostMicros: trainingCostMicros(model, steps),
  });
  await enqueueOrRelease(gen);
  return gen;
}

/** The most recent training run for a character, if any. */
export async function latestTraining(characterId: string) {
  const [g] = await db()
    .select()
    .from(generations)
    .where(and(eq(generations.kind, "train"), sql`${generations.inputs}->>'characterId' = ${characterId}`))
    .orderBy(desc(generations.createdAt))
    .limit(1);
  return g ?? null;
}
