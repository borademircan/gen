import { randomUUID } from "node:crypto";
import { asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { Generation, Model, User } from "@/db/schema";
import {
  createImageGeneration,
  createVideoGeneration,
  enqueueOrRelease,
  getGenerationView,
  InputError,
  listModels,
} from "@/lib/generations";
import { estimateImageMicros, estimateVideoMicros, IMAGE_SIZES, type ImageSize } from "@/lib/pricing";

// One-click apps: a recipe is JSON (apps/*.json) describing the inputs a person fills in and
// the model steps to run. Adding an app means adding a recipe file and re-running the seed.

const id = z.string().regex(/^[a-z][a-z0-9_]{0,30}$/, "ids are lowercase letters, digits and _");

const inputDef = z.discriminatedUnion("type", [
  z.object({ id, type: z.literal("image"), label: z.string(), help: z.string().optional(), optional: z.boolean().default(false) }),
  z.object({
    id,
    type: z.literal("choice"),
    label: z.string(),
    options: z.array(z.object({ value: z.string().min(1), label: z.string() })).min(1),
  }),
  z.object({
    id,
    type: z.literal("text"),
    label: z.string(),
    placeholder: z.string().optional(),
    maxLength: z.number().int().min(1).max(500).default(200),
    optional: z.boolean().default(false),
  }),
]);

const stepDef = z.discriminatedUnion("type", [
  z.object({
    id,
    type: z.literal("image"),
    /** Preferred models first; the first one set up on this server is used. */
    models: z.array(z.string()).min(1),
    prompt: z.string().min(1),
    /** Image inputs sent to the model to edit or combine. */
    images: z.array(id).max(4).default([]),
    aspectRatio: z.string().optional(),
    imageSize: z.enum(Object.keys(IMAGE_SIZES) as [ImageSize, ...ImageSize[]]).optional(),
    numImages: z.number().int().min(1).max(4).default(1),
  }),
  z.object({
    id,
    type: z.literal("video"),
    models: z.array(z.string()).min(1),
    prompt: z.string().min(1),
    /** The first frame: an image input, or the output of an earlier image step. */
    from: id,
    duration: z.number().int().min(1).max(15).default(5),
    resolution: z.string().optional(),
    ratio: z.string().optional(),
    audio: z.boolean().default(false),
  }),
]);

const recipeDef = z.object({
  slug: z.string().regex(/^[a-z0-9-]{2,40}$/),
  name: z.string().min(1).max(40),
  description: z.string().min(1).max(200),
  sortOrder: z.number().int().default(0),
  inputs: z.array(inputDef).min(1).max(8),
  steps: z.array(stepDef).min(1).max(6),
});

export type Recipe = z.infer<typeof recipeDef>;
export type RecipeInput = Recipe["inputs"][number];
export type RecipeStep = Recipe["steps"][number];

/** Validates a recipe, including that every reference points at something that exists. */
export function parseRecipe(raw: unknown, source = "recipe"): Recipe {
  const parsed = recipeDef.safeParse(raw);
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    throw new Error(`${source}: ${i.path.join(".")}: ${i.message}`);
  }
  const r = parsed.data;
  const inputs = new Map(r.inputs.map((x) => [x.id, x]));
  const seen = new Set<string>();
  if (inputs.size !== r.inputs.length) throw new Error(`${source}: duplicate input ids`);
  for (const s of r.steps) {
    if (seen.has(s.id) || inputs.has(s.id)) throw new Error(`${source}: step id "${s.id}" is used twice`);
    for (const v of s.prompt.matchAll(/\{\{(\w+)\}\}/g)) {
      const ref = inputs.get(v[1]);
      if (!ref || ref.type === "image") throw new Error(`${source}: step "${s.id}" prompt uses {{${v[1]}}}, which isn't a text or choice input`);
    }
    if (s.type === "image") {
      for (const im of s.images) if (inputs.get(im)?.type !== "image") throw new Error(`${source}: step "${s.id}" image "${im}" isn't an image input`);
    } else {
      const fromStep = r.steps.find((x) => x.id === s.from);
      const ok = inputs.get(s.from)?.type === "image" || (fromStep?.type === "image" && seen.has(s.from));
      if (!ok) throw new Error(`${source}: video step "${s.id}" starts from "${s.from}", which isn't an image input or an earlier image step`);
    }
    seen.add(s.id);
  }
  return r;
}

// ---------- Reading apps ----------

export async function listApps(): Promise<Recipe[]> {
  const rows = await db().select().from(schema.apps).where(eq(schema.apps.enabled, true)).orderBy(asc(schema.apps.sortOrder));
  return rows.map((r) => parseRecipe(r.recipe, r.slug));
}

export async function getApp(slug: string): Promise<Recipe | null> {
  const [row] = await db().select().from(schema.apps).where(eq(schema.apps.slug, slug));
  return row?.enabled ? parseRecipe(row.recipe, row.slug) : null;
}

// ---------- Planning: which model each step uses, and what it will cost ----------

export type PlannedStep = { step: RecipeStep; model: Model | null; estMicros: number };

function closest(allowed: number[], want: number) {
  return allowed.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a));
}

/** Settings a step will actually use with this model (falls back to what the model supports). */
function videoSettings(step: Extract<RecipeStep, { type: "video" }>, m: Model) {
  const c = m.capabilities;
  const durations = c.durations ?? Array.from({ length: (c.maxDuration ?? 10) - (c.minDuration ?? 1) + 1 }, (_, i) => (c.minDuration ?? 1) + i);
  return {
    resolution: c.resolutions ? (step.resolution && c.resolutions.includes(step.resolution) ? step.resolution : c.resolutions[0]) : null,
    ratio: c.ratios ? (step.ratio && c.ratios.includes(step.ratio) ? step.ratio : c.ratios[0]) : null,
    duration: durations.includes(step.duration) ? step.duration : closest(durations, step.duration),
    audio: step.audio && Boolean(c.supportsAudio),
  };
}

function imageShape(step: Extract<RecipeStep, { type: "image" }>, m: Model) {
  if (m.capabilities.aspectRatios) {
    // With input images, "auto" keeps their shape (edit endpoints only).
    return { aspectRatio: step.aspectRatio ?? (step.images.length ? "auto" : "1:1") };
  }
  return { imageSize: step.imageSize ?? "landscape_4_3" };
}

export async function planApp(recipe: Recipe): Promise<PlannedStep[]> {
  const [images, videos] = await Promise.all([listModels("image"), listModels("video")]);
  return recipe.steps.map((step) => {
    const pool = step.type === "image" ? images : videos;
    const model =
      step.models
        .map((mid) => pool.find((m) => m.id === mid))
        .find((m): m is Model => Boolean(m && (step.type !== "image" || !step.images.length || m.capabilities.supportsReferences))) ?? null;
    if (!model) return { step, model: null, estMicros: 0 };
    if (step.type === "image") {
      const shape = imageShape(step, model);
      const size = "imageSize" in shape ? (shape.imageSize ?? null) : null;
      return { step, model, estMicros: estimateImageMicros(model.pricing, size, step.numImages) };
    }
    const v = videoSettings(step, model);
    // A video step always starts from an image, so ratio-from-image rules apply.
    const ratio = model.capabilities.startImageForcesRatio ? null : v.ratio;
    return { step, model, estMicros: estimateVideoMicros(model.pricing, model.capabilities, { resolution: v.resolution, ratio, duration: v.duration, audio: v.audio }) };
  });
}

// ---------- Running ----------

function fill(template: string, recipe: Recipe, values: Record<string, string>) {
  return template
    .replace(/\{\{(\w+)\}\}/g, (_, k: string) => {
      const def = recipe.inputs.find((i) => i.id === k);
      const v = values[k] ?? "";
      if (def?.type === "choice") return def.options.find((o) => o.value === v)?.value ?? "";
      return v;
    })
    .replace(/\s+/g, " ")
    .replace(/\s+([.,])/g, "$1")
    .trim();
}

export async function runApp(user: User, slug: string, rawValues: unknown) {
  const recipe = await getApp(slug);
  if (!recipe) throw new InputError("App not found");
  const values = z.record(z.string(), z.string()).safeParse(rawValues ?? {});
  if (!values.success) throw new InputError("Invalid inputs");
  const v = values.data;

  for (const input of recipe.inputs) {
    const val = v[input.id]?.trim() ?? "";
    if (input.type === "choice") {
      if (!input.options.some((o) => o.value === val)) throw new InputError(`Pick an option for "${input.label}"`);
    } else if (input.type === "text") {
      if (!val && !input.optional) throw new InputError(`Fill in "${input.label}"`);
      if (val.length > input.maxLength) throw new InputError(`"${input.label}" is too long`);
    } else if (!val && !input.optional) {
      throw new InputError(`Add an image for "${input.label}"`);
    }
  }

  const plan = await planApp(recipe);
  const missing = plan.find((p) => !p.model);
  if (missing) throw new InputError(`This app needs a model that isn't set up (step "${missing.step.id}"). Check the Keys page.`);

  const runId = randomUUID();
  const created = new Map<string, Generation>();
  try {
    for (const { step, model } of plan) {
      const meta = { appSlug: recipe.slug, appName: recipe.name, appRunId: runId, appStep: step.id };
      const prompt = fill(step.prompt, recipe, v);
      if (step.type === "image") {
        const gen = await createImageGeneration(
          user,
          {
            modelId: model!.id,
            prompt,
            numImages: step.numImages,
            inputImageAssetIds: step.images.map((im) => v[im]).filter(Boolean),
            ...imageShape(step, model!),
          },
          { enqueue: false, meta },
        );
        created.set(step.id, gen);
      } else {
        const s = videoSettings(step, model!);
        const fromStep = created.get(step.from);
        const gen = await createVideoGeneration(
          user,
          {
            modelId: model!.id,
            prompt,
            resolution: s.resolution,
            ratio: s.ratio,
            duration: s.duration,
            generateAudio: s.audio,
            startAssetId: fromStep ? null : v[step.from],
          },
          { enqueue: false, meta, waitFor: fromStep?.id },
        );
        created.set(step.id, gen);
      }
    }
  } catch (e) {
    // Release what was already reserved; nothing has started yet.
    const ids = [...created.values()].map((g) => g.id);
    if (ids.length) {
      await db()
        .update(schema.generations)
        .set({ status: "failed", error: "Cancelled: another step of this app couldn't start", completedAt: new Date() })
        .where(inArray(schema.generations.id, ids));
    }
    throw e;
  }

  // Start every step that doesn't wait for another one; chained steps start when their input is ready.
  for (const gen of created.values()) {
    if (!(gen.inputs as { keyframeGenerationId?: string }).keyframeGenerationId) await enqueueOrRelease(gen);
  }
  const views = await Promise.all([...created.values()].map((g) => getGenerationView(g.id)));
  return { runId, generations: views.filter((g) => g !== null) };
}
