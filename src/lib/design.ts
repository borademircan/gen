import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { Generation, User } from "@/db/schema";
import { isDryRun, reserveAndCreateGeneration } from "@/lib/budget";
import { designAssetIds, designDocSchema, emptyDesign, type DesignDoc } from "@/lib/design-doc";
import { enqueueOrRelease, InputError } from "@/lib/generations";
import { publicUrl } from "@/lib/storage";
import { studioMedia } from "@/lib/studio";

// Designs: still images made of layers, saved as you edit and exported to a PNG by the worker
// (providers/studio, model "design-render"), free. Designs are private to the person who made
// them; exports land in the shared library like any other image.

const { designs, assets, models } = schema;

export type Design = { id: string; name: string; doc: DesignDoc; updatedAt: string; isPrivate: boolean };

function view(d: typeof designs.$inferSelect): Design {
  const parsed = designDocSchema.safeParse(d.doc);
  return { id: d.id, name: d.name, doc: parsed.success ? parsed.data : emptyDesign(), updatedAt: d.updatedAt.toISOString(), isPrivate: Boolean(d.privateTo) };
}

/** Checks a layer list; a bad one becomes one readable sentence naming the layer. */
export function parseDesignDoc(raw: unknown): DesignDoc {
  const parsed = designDocSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const at = issue?.path ?? [];
  // Name the layer by its place and id, so whoever wrote it (a person or the Assistant) can find it.
  const raws = (raw as { layers?: unknown } | null)?.layers;
  const layerRaw = at[0] === "layers" && typeof at[1] === "number" && Array.isArray(raws) ? (raws[at[1]] as Record<string, unknown> | undefined) : undefined;
  const label = layerRaw && typeof layerRaw.id === "string" ? ` “${layerRaw.id}”` : "";
  const where =
    at[0] === "layers" && typeof at[1] === "number" ? `Layer ${at[1] + 1}${label}${at.length > 2 ? ` (${at.slice(2).join(".")})` : ""}: ` : at.length ? `${at.join(".")}: ` : "";
  throw new InputError(`${where}${issue?.message ?? "The design is not valid"}`);
}

async function ownDesign(user: User, id: string) {
  if (!z.string().uuid().safeParse(id).success) throw new InputError("Design not found");
  const [d] = await db()
    .select()
    .from(designs)
    .where(and(eq(designs.id, id), eq(designs.userId, user.id)));
  if (!d) throw new InputError("Design not found");
  return d;
}

export async function listDesigns(user: User): Promise<Design[]> {
  const rows = await db().select().from(designs).where(eq(designs.userId, user.id)).orderBy(desc(designs.updatedAt));
  return rows.map(view);
}

/** The user's designs among `ids`, newest edit first (for a project or folder view). */
export async function designsByIds(user: User, ids: string[]): Promise<Design[]> {
  if (!ids.length) return [];
  const rows = await db()
    .select()
    .from(designs)
    .where(and(eq(designs.userId, user.id), inArray(designs.id, ids)))
    .orderBy(desc(designs.updatedAt));
  return rows.map(view);
}

export async function getDesign(user: User, id: string): Promise<Design | null> {
  try {
    return view(await ownDesign(user, id));
  } catch (e) {
    if (e instanceof InputError) return null;
    throw e;
  }
}

/** Every library image a design uses must still be there, and be an image. */
async function checkImages(d: DesignDoc) {
  const ids = designAssetIds(d);
  if (!ids.length) return;
  const rows = await db().select({ id: assets.id, type: assets.type }).from(assets).where(inArray(assets.id, ids));
  d.layers.forEach((l, i) => {
    if (l.type !== "image") return;
    const r = rows.find((x) => x.id === l.assetId);
    const what = `Layer ${i + 1} (“${l.name ?? l.id}”)`;
    if (!r) throw new InputError(`${what}: that image is no longer in the library. Replace it or remove the layer.`);
    if (r.type !== "image") throw new InputError(`${what} needs an image, not ${r.type === "audio" ? "audio" : `a ${r.type}`}`);
  });
}

const nameSchema = z.string().trim().min(1, "Give the design a name").max(80);

function readName(raw: unknown, fallback: string): string {
  if (raw === undefined) return fallback;
  const parsed = nameSchema.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid name");
  return parsed.data;
}

export async function createDesign(user: User, raw: { name?: unknown; doc?: unknown } = {}): Promise<Design> {
  const name = readName(raw.name, "Untitled design");
  const doc = raw.doc === undefined ? emptyDesign() : parseDesignDoc(raw.doc);
  await checkImages(doc);
  // Inside a quote (a dry run) nothing is written: it only shows what would happen.
  if (isDryRun()) return { id: randomUUID(), name, doc, updatedAt: new Date().toISOString(), isPrivate: false };
  const [d] = await db().insert(designs).values({ userId: user.id, name, doc }).returning();
  return view(d);
}

/** Saves a new name, a whole new layer list, or both. */
export async function saveDesign(user: User, id: string, raw: { name?: unknown; doc?: unknown }): Promise<Design> {
  const current = view(await ownDesign(user, id));
  const name = readName(raw.name, current.name);
  const doc = raw.doc === undefined ? current.doc : parseDesignDoc(raw.doc);
  if (raw.doc !== undefined) await checkImages(doc);
  if (isDryRun()) return { ...current, name, doc };
  const [d] = await db().update(designs).set({ name, doc, updatedAt: new Date() }).where(eq(designs.id, id)).returning();
  return view(d);
}

export async function deleteDesign(user: User, id: string): Promise<void> {
  await ownDesign(user, id);
  if (isDryRun()) return;
  await db().delete(designs).where(eq(designs.id, id));
}

async function startExport(user: User, designId: string, name: string, doc: DesignDoc, parentId?: string): Promise<Generation> {
  if (!doc.background && !doc.layers.some((l) => !l.hidden)) throw new InputError("Add a background or at least one layer before exporting");
  await checkImages(doc);
  const [model] = await db()
    .select()
    .from(models)
    .where(and(eq(models.id, "design-render"), eq(models.enabled, true)));
  if (!model) throw new InputError("Designs aren't set up on this server yet (run the seed)");
  const gen = await reserveAndCreateGeneration({
    userId: user.id,
    model,
    kind: "image",
    inputs: { prompt: name, designId, design: doc, width: doc.width, height: doc.height },
    estCostMicros: 0,
    parentId,
  });
  await enqueueOrRelease(gen);
  return gen;
}

/** Exports the design as last saved to a PNG in the library. */
export async function exportDesign(user: User, id: string): Promise<Generation> {
  const d = view(await ownDesign(user, id));
  return startExport(user, d.id, d.name, d.doc);
}

/** Rerun from the library: the same layers as that export, not the design as it is now. */
export async function reexportDesign(user: User, gen: Generation): Promise<Generation> {
  return startExport(user, String(gen.inputs.designId ?? ""), String(gen.inputs.prompt ?? "Design"), parseDesignDoc(gen.inputs.design), gen.id);
}

/** A library image to put in a design. */
export type DesignImage = { id: string; url: string; label: string; width: number | null; height: number | null };

/** Library images for the picker: finished results and uploads, newest first. */
export async function designImages(): Promise<DesignImage[]> {
  return (await studioMedia()).filter((m) => m.type === "image").map((m) => ({ id: m.id, url: m.url, label: m.label, width: m.width, height: m.height }));
}

/**
 * Where each image the designs use can be loaded from (asset id → URL). `preview` asks for the
 * 800-pixel copy instead of the original: list tiles are small, and originals are often 2 MB each.
 */
export async function designImageUrls(docs: DesignDoc[], preview = false): Promise<Record<string, string>> {
  const ids = [...new Set(docs.flatMap(designAssetIds))];
  if (!ids.length) return {};
  const rows = await db().select({ id: assets.id, key: assets.storageKey }).from(assets).where(inArray(assets.id, ids));
  return Object.fromEntries(
    rows.map((r) => {
      const url = publicUrl(r.key);
      return [r.id, preview && url.startsWith("/media/") ? `${url}?w=800` : url];
    }),
  );
}

/**
 * Changes a design the way the Assistant does: `change` gets the saved design and returns the new
 * one (unchecked); it's checked and saved like an edit in the editor. A mistake comes back as one
 * sentence, so the Assistant can fix its call.
 */
export async function editDesign(user: User, id: string, change: (d: Design) => { name?: unknown; doc?: unknown }): Promise<Design> {
  const current = view(await ownDesign(user, id));
  let next: { name?: unknown; doc?: unknown };
  try {
    next = change(current);
  } catch (e) {
    if (e instanceof InputError) throw e;
    throw new InputError(e instanceof Error ? e.message : String(e));
  }
  return saveDesign(user, id, next);
}

/** A design for the Assistant to read: its size, background and layers (bottom first), with a link. */
export function designForAgent(d: Design) {
  return {
    id: d.id,
    name: d.name,
    link: `/designs/${d.id}`,
    width: d.doc.width,
    height: d.doc.height,
    background: d.doc.background ?? "none (see-through PNG)",
    layers: d.doc.layers,
  };
}
