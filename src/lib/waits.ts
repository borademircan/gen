import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { isDryRun } from "@/lib/budget";
import { enqueueSubmit } from "@/lib/queue";
import { readObject } from "@/lib/storage";

// Chained jobs (see the generation_waits table): a job that needs other jobs' outputs stays
// queued, its cost reserved, until every input slot it waits on has been filled.

const { generations, generationWaits, assets } = schema;

export type Wait = {
  /**
   * The input this fills: "startAssetId", "endAssetId", "audioAssetId", "imageAssetId", "inputImageAssetIds.<n>", "videoAssetIds.<n>" (a canvas Join's clips),
   * "voiceAssetId" / "musicAssetId" (an Animation's own tracks), "frameAssetIds.<0|1>" (a canvas Bridge's two images),
   * or "promptText.<n>": text another job wrote (Read image), added to the end of the prompt.
   */
  slot: string;
  sourceGenerationId: string;
  /** Which of the source's outputs (in order) to use. */
  outputIndex?: number;
  /** Shown on the waiting job if the source fails. */
  failMessage: string;
};

const SLOT = /^(startAssetId|endAssetId|audioAssetId|imageAssetId|voiceAssetId|musicAssetId|inputImageAssetIds\.[0-3]|videoAssetIds\.[0-7]|frameAssetIds\.[01]|promptText\.[0-7])$/;

export async function addWaits(generationId: string, waits: Wait[]) {
  if (!waits.length || isDryRun()) return; // a quote creates nothing
  for (const w of waits) if (!SLOT.test(w.slot)) throw new Error(`Unknown wait slot "${w.slot}"`);
  await db()
    .insert(generationWaits)
    .values(waits.map((w) => ({ generationId, sourceGenerationId: w.sourceGenerationId, slot: w.slot, outputIndex: w.outputIndex ?? 0, failMessage: w.failMessage })));
}

/** Writes an asset id into a job's inputs at a slot ("inputImageAssetIds.2" sets array index 2). */
export function applySlot(inputs: Record<string, unknown>, slot: string, assetId: string): Record<string, unknown> {
  const [field, index] = slot.split(".");
  if (index === undefined) return { ...inputs, [field]: assetId };
  const list = Array.isArray(inputs[field]) ? [...(inputs[field] as unknown[])] : [];
  list[Number(index)] = assetId;
  return { ...inputs, [field]: list };
}

export async function hasUnfilledWaits(generationId: string): Promise<boolean> {
  const [row] = await db()
    .select({ id: generationWaits.id })
    .from(generationWaits)
    .where(and(eq(generationWaits.generationId, generationId), isNull(generationWaits.filledAssetId)))
    .limit(1);
  return Boolean(row);
}

/** Queues the jobs among `ids` that are still queued and have every input ready. */
export async function enqueueReady(ids: string[]) {
  if (!ids.length || isDryRun()) return;
  const queued = await db()
    .select({ id: generations.id })
    .from(generations)
    .where(and(inArray(generations.id, ids), eq(generations.status, "queued")));
  for (const { id } of queued) {
    if (!(await hasUnfilledWaits(id))) await enqueueSubmit(id);
  }
}

/**
 * A job finished: fill the slots waiting on its outputs, and queue each waiting job whose
 * inputs are now all ready. A slot whose output doesn't exist fails its job via `fail`.
 */
export async function releaseFrom(sourceId: string, fail: (id: string, error: string) => Promise<void>) {
  const waits = await db()
    .select()
    .from(generationWaits)
    .where(and(eq(generationWaits.sourceGenerationId, sourceId), isNull(generationWaits.filledAssetId)));
  if (!waits.length) return;
  const outputs = await db().select({ id: assets.id }).from(assets).where(eq(assets.generationId, sourceId)).orderBy(assets.storageKey);

  const touched = new Set<string>();
  for (const w of waits) {
    const output = outputs[w.outputIndex];
    if (!output) {
      await fail(w.generationId, `${w.failMessage} (no output)`);
      continue;
    }
    await db().update(generationWaits).set({ filledAssetId: output.id }).where(eq(generationWaits.id, w.id));
    touched.add(w.generationId);
  }

  for (const id of touched) {
    const [gen] = await db().select().from(generations).where(eq(generations.id, id));
    if (!gen || gen.status !== "queued" || (await hasUnfilledWaits(id))) continue;
    const all = await db().select().from(generationWaits).where(eq(generationWaits.generationId, id));
    let inputs = gen.inputs;
    const texts: { n: number; text: string }[] = [];
    let failed = false;
    for (const w of all) {
      const n = /^promptText\.(\d)$/.exec(w.slot)?.[1];
      if (n === undefined) {
        inputs = applySlot(inputs, w.slot, w.filledAssetId!);
        continue;
      }
      const [a] = await db().select({ key: assets.storageKey, type: assets.type }).from(assets).where(eq(assets.id, w.filledAssetId!));
      if (a?.type !== "text") {
        await fail(id, `${w.failMessage} (no text)`);
        failed = true;
        break;
      }
      texts.push({ n: Number(n), text: (await readObject(a.key)).toString("utf8").trim() });
    }
    if (failed) continue;
    if (texts.length) {
      const added = texts.sort((x, y) => x.n - y.n).map((t) => t.text);
      inputs = { ...inputs, prompt: [String(inputs.prompt ?? "").trim(), ...added].filter(Boolean).join("\n") };
    }
    await db().update(generations).set({ inputs }).where(eq(generations.id, id));
    await enqueueSubmit(id);
    console.info(`[worker] ${id} inputs ready (${all.map((w) => w.slot).join(", ")}), queued`);
  }
}

/** Jobs waiting (directly) on a job, with the message each should fail with if it fails. */
export async function waitersOf(sourceId: string) {
  return db()
    .select({ generationId: generationWaits.generationId, failMessage: generationWaits.failMessage })
    .from(generationWaits)
    .where(eq(generationWaits.sourceGenerationId, sourceId));
}

/** Queued jobs that still wait on something, with what they wait on (for recovery after a restart). */
export async function pendingWaits() {
  return db()
    .select({ generationId: generationWaits.generationId, sourceGenerationId: generationWaits.sourceGenerationId, failMessage: generationWaits.failMessage })
    .from(generationWaits)
    .innerJoin(generations, eq(generations.id, generationWaits.generationId))
    .where(and(isNull(generationWaits.filledAssetId), eq(generations.status, "queued")));
}
