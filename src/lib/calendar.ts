import "server-only";
import { and, asc, eq, inArray, max } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { CAPTION_PLATFORMS, DAY, EPISODE_STATUSES, SERIES_COLORS, roleFor, type Captions, type EpisodeItemKind, type ItemRole } from "@/lib/calendar-shared";
import { runClaude } from "@/lib/claude-cli";
import { designImageUrls, designsByIds, type Design } from "@/lib/design";
import { listGenerations, type GenerationView } from "@/lib/generations";
import { studioCovers, studioProjectsByIds, type StudioCover } from "@/lib/studio";
import { InputError } from "@/lib/generations";

// The content calendar: your series and their episodes. Each person sees and edits their own.

const { series, episodes, episodeItems, generations } = schema;

export type EpisodeView = {
  id: string;
  seriesId: string;
  number: number;
  title: string;
  mainIdea: string;
  script: string;
  status: string;
  publishOn: string | null;
  publishedUrl: string;
  captions: Captions;
  /** What is linked to it, by role (filled in by listSeries). */
  has: { video: boolean; thumbnail: boolean };
  updatedAt: string;
};

export type SeriesView = { id: string; name: string; description: string; color: string; episodes: EpisodeView[] };

const uuid = z.string().uuid();

const episodeView = (e: typeof episodes.$inferSelect): EpisodeView => ({
  id: e.id,
  seriesId: e.seriesId,
  number: e.number,
  title: e.title,
  mainIdea: e.mainIdea,
  script: e.script,
  status: e.status,
  publishOn: e.publishOn,
  publishedUrl: e.publishedUrl,
  captions: e.captions ?? {},
  has: { video: false, thumbnail: false },
  updatedAt: e.updatedAt.toISOString(),
});

/** Your series, oldest first (so their order stays put), each with its episodes by number. */
export async function listSeries(user: User): Promise<SeriesView[]> {
  const rows = await db().select().from(series).where(eq(series.userId, user.id)).orderBy(asc(series.createdAt));
  if (!rows.length) return [];
  const eps = await db()
    .select()
    .from(episodes)
    .where(inArray(episodes.seriesId, rows.map((s) => s.id)))
    .orderBy(asc(episodes.number), asc(episodes.createdAt));
  const roles = eps.length
    ? await db()
        .selectDistinct({ episodeId: episodeItems.episodeId, role: episodeItems.role })
        .from(episodeItems)
        .where(inArray(episodeItems.episodeId, eps.map((e) => e.id)))
    : [];
  const has = (id: string, role: ItemRole) => roles.some((r) => r.episodeId === id && r.role === role);
  return rows.map((s) => ({
    id: s.id,
    name: s.name,
    description: s.description,
    color: s.color,
    episodes: eps.filter((e) => e.seriesId === s.id).map((e) => ({ ...episodeView(e), has: { video: has(e.id, "video"), thumbnail: has(e.id, "thumbnail") } })),
  }));
}

async function ownSeries(user: User, id: unknown) {
  const parsed = uuid.safeParse(id);
  if (!parsed.success) throw new InputError("Series not found");
  const [s] = await db().select().from(series).where(and(eq(series.id, parsed.data), eq(series.userId, user.id)));
  if (!s) throw new InputError("Series not found");
  return s;
}

async function ownEpisode(user: User, id: unknown) {
  const parsed = uuid.safeParse(id);
  if (!parsed.success) throw new InputError("Episode not found");
  const [row] = await db()
    .select({ episode: episodes })
    .from(episodes)
    .innerJoin(series, eq(series.id, episodes.seriesId))
    .where(and(eq(episodes.id, parsed.data), eq(series.userId, user.id)));
  if (!row) throw new InputError("Episode not found");
  return row.episode;
}

/** Turns a schema failure into the sentence the page shows. */
function check<T>(shape: z.ZodType<T>, body: unknown): T {
  const r = shape.safeParse(body);
  if (r.success) return r.data;
  throw new InputError(r.error.issues[0]?.message ?? "Check the fields and try again");
}

const seriesFields = z.object({
  name: z.string().trim().min(1, "Give the series a name").max(120, "Keep the name under 120 characters"),
  description: z.string().max(2000, "Keep the description under 2,000 characters").optional(),
  color: z.enum(SERIES_COLORS).optional(),
});

export async function createSeries(user: User, body: unknown): Promise<SeriesView> {
  const f = check(seriesFields, body);
  const used = await db().select({ id: series.id }).from(series).where(eq(series.userId, user.id));
  const [s] = await db()
    .insert(series)
    .values({ userId: user.id, name: f.name, description: f.description?.trim() ?? "", color: f.color ?? SERIES_COLORS[used.length % SERIES_COLORS.length] })
    .returning();
  return { id: s.id, name: s.name, description: s.description, color: s.color, episodes: [] };
}

export async function updateSeries(user: User, id: unknown, body: unknown): Promise<void> {
  const s = await ownSeries(user, id);
  const f = check(seriesFields.partial(), body);
  await db()
    .update(series)
    .set({ ...f, ...(f.description !== undefined ? { description: f.description.trim() } : {}), updatedAt: new Date() })
    .where(eq(series.id, s.id));
}

/** Deletes a series and its episodes. */
export async function deleteSeries(user: User, id: unknown): Promise<void> {
  const s = await ownSeries(user, id);
  await db().delete(series).where(eq(series.id, s.id));
}

const STATUS_VALUES = EPISODE_STATUSES.map((s) => s.value) as [string, ...string[]];

const episodeFields = z.object({
  seriesId: uuid,
  number: z.number().int().min(0).max(9999),
  title: z.string().max(200, "Keep the title under 200 characters"),
  mainIdea: z.string().max(2000, "Keep the main idea under 2,000 characters"),
  script: z.string().max(50_000, "Keep the script under 50,000 characters"),
  status: z.enum(STATUS_VALUES, { message: "Pick a status" }),
  publishOn: z.string().regex(DAY, "Pick a day").nullable(),
  publishedUrl: z.union([z.literal(""), z.string().url("Enter the full link, starting with https://").max(2000)]),
  captions: z.object(
    Object.fromEntries(
      CAPTION_PLATFORMS.map((p) => [
        p.key,
        z.object(Object.fromEntries(p.fields.map((f) => [f.key, z.string().max(f.max, `Keep the ${p.label} ${f.label.toLowerCase()} under ${f.max.toLocaleString("en")} characters`).optional()]))).strict().optional(),
      ]),
    ),
  ).strict(),
});

function cleanCaptions(c: Record<string, Record<string, string | undefined> | undefined>): Captions {
  const out: Captions = {};
  for (const [platform, fields] of Object.entries(c)) {
    const kept = Object.fromEntries(Object.entries(fields ?? {}).filter((x): x is [string, string] => Boolean(x[1]?.trim())));
    if (Object.keys(kept).length) out[platform] = kept;
  }
  return out;
}

/** A new episode at the end of a series (the next number), optionally on a day. */
export async function createEpisode(user: User, body: unknown): Promise<EpisodeView> {
  const f = check(episodeFields.pick({ seriesId: true, title: true, publishOn: true }).partial({ title: true, publishOn: true }), body);
  const s = await ownSeries(user, f.seriesId);
  const [{ last }] = await db().select({ last: max(episodes.number) }).from(episodes).where(eq(episodes.seriesId, s.id));
  const [e] = await db()
    .insert(episodes)
    .values({ seriesId: s.id, number: (last ?? 0) + 1, title: f.title?.trim() ?? "", publishOn: f.publishOn ?? null })
    .returning();
  return episodeView(e);
}

export async function getEpisode(user: User, id: string): Promise<EpisodeView | null> {
  try {
    return episodeView(await ownEpisode(user, id));
  } catch (e) {
    if (e instanceof InputError) return null;
    throw e;
  }
}

/** Changes any of an episode's fields; moving it to another series needs that series to be yours too. */
export async function updateEpisode(user: User, id: unknown, body: unknown): Promise<EpisodeView> {
  const e = await ownEpisode(user, id);
  const { captions, ...rest } = check(episodeFields.partial(), body);
  if (rest.seriesId && rest.seriesId !== e.seriesId) await ownSeries(user, rest.seriesId);
  const [next] = await db()
    .update(episodes)
    .set({
      ...rest,
      ...(rest.title !== undefined ? { title: rest.title.trim() } : {}),
      // Empty fields are dropped, so the stored captions hold only text.
      ...(captions !== undefined ? { captions: cleanCaptions(captions) } : {}),
      updatedAt: new Date(),
    })
    .where(eq(episodes.id, e.id))
    .returning();
  return episodeView(next);
}

export async function deleteEpisode(user: User, id: unknown): Promise<void> {
  const e = await ownEpisode(user, id);
  await db().delete(episodes).where(eq(episodes.id, e.id));
}

/** An episode to pick in "Add to episode": its series and what it's called. */
export type EpisodeChoice = { id: string; label: string; seriesId: string; seriesName: string; color: string };

/** Every episode of yours, series by series, for the "Add to episode" menus. */
export async function episodeChoices(user: User): Promise<EpisodeChoice[]> {
  const rows = await db()
    .select({ id: episodes.id, number: episodes.number, title: episodes.title, seriesId: series.id, seriesName: series.name, color: series.color })
    .from(episodes)
    .innerJoin(series, eq(series.id, episodes.seriesId))
    .where(eq(series.userId, user.id))
    .orderBy(asc(series.createdAt), asc(episodes.number));
  return rows.map((r) => ({ id: r.id, label: `Ep ${r.number}${r.title ? ` · ${r.title}` : ""}`, seriesId: r.seriesId, seriesName: r.seriesName, color: r.color }));
}

/** For tiles: which of your episodes each item is in (item id → episode ids). */
export async function episodesOf(user: User, kind: EpisodeItemKind, ids: string[]): Promise<Record<string, string[]>> {
  if (!ids.length) return {};
  const rows = await db()
    .select({ itemId: episodeItems.itemId, episodeId: episodeItems.episodeId })
    .from(episodeItems)
    .innerJoin(episodes, eq(episodes.id, episodeItems.episodeId))
    .innerJoin(series, eq(series.id, episodes.seriesId))
    .where(and(eq(episodeItems.kind, kind), inArray(episodeItems.itemId, ids), eq(series.userId, user.id)));
  const out: Record<string, string[]> = {};
  for (const r of rows) (out[r.itemId] ??= []).push(r.episodeId);
  return out;
}

/**
 * Links an item to an episode, or unlinks it. Designs and Studio videos must be yours; a library
 * item must be one you can see. The role comes from what the item is (roleFor).
 */
export async function setEpisodeItem(user: User, episodeId: unknown, body: unknown): Promise<void> {
  const e = await ownEpisode(user, episodeId);
  const f = check(z.object({ kind: z.enum(["generation", "design", "studio"]), id: uuid, on: z.boolean() }), body);
  if (!f.on) {
    await db().delete(episodeItems).where(and(eq(episodeItems.episodeId, e.id), eq(episodeItems.kind, f.kind), eq(episodeItems.itemId, f.id)));
    return;
  }
  let role: ItemRole;
  if (f.kind === "generation") {
    const [g] = await db().select({ kind: generations.kind, privateTo: generations.privateTo }).from(generations).where(eq(generations.id, f.id));
    if (!g || (g.privateTo && g.privateTo !== user.id)) throw new InputError("That item isn't in your library");
    role = roleFor("generation", g.kind);
  } else {
    const found = f.kind === "design" ? await designsByIds(user, [f.id]) : await studioProjectsByIds(user, [f.id]);
    if (!found.length) throw new InputError(f.kind === "design" ? "Design not found" : "Studio video not found");
    role = roleFor(f.kind);
  }
  await db().insert(episodeItems).values({ episodeId: e.id, kind: f.kind, itemId: f.id, role }).onConflictDoNothing();
}

export type EpisodeContent = {
  items: { kind: EpisodeItemKind; id: string; role: ItemRole }[];
  generations: GenerationView[];
  designs: Design[];
  designImages: Record<string, string>;
  studio: { id: string; name: string; cover: StudioCover | null }[];
};

/** What an episode is made of, with what each tile needs to show it. Items since deleted are left out. */
export async function episodeContent(user: User, episodeId: string): Promise<EpisodeContent> {
  const links = await db().select().from(episodeItems).where(eq(episodeItems.episodeId, episodeId)).orderBy(asc(episodeItems.addedAt));
  const idsOf = (k: EpisodeItemKind) => links.filter((l) => l.kind === k).map((l) => l.itemId);
  const [gens, designs, studio] = await Promise.all([
    idsOf("generation").length ? listGenerations({ ids: idsOf("generation"), limit: 200 }) : Promise.resolve([]),
    designsByIds(user, idsOf("design")),
    studioProjectsByIds(user, idsOf("studio")),
  ]);
  const visible = gens.filter((g) => !g.privateTo || g.privateTo === user.id);
  const [designImages, covers] = await Promise.all([designImageUrls(designs.map((d) => d.doc), true), studioCovers(user, studio)]);
  const present = new Set([...visible.map((g) => `generation:${g.id}`), ...designs.map((d) => `design:${d.id}`), ...studio.map((p) => `studio:${p.id}`)]);
  return {
    items: links.filter((l) => present.has(`${l.kind}:${l.itemId}`)).map((l) => ({ kind: l.kind as EpisodeItemKind, id: l.itemId, role: l.role as ItemRole })),
    generations: visible,
    designs,
    designImages,
    studio: studio.map((p) => ({ id: p.id, name: p.name, cover: covers[p.id] ?? null })),
  };
}

/**
 * Claude drafts one platform's caption from the episode's title, main idea and script (and the
 * series it's in). Returns the fields; nothing is saved until the person presses Save.
 */
export async function draftCaptions(user: User, episodeId: unknown, platform: unknown): Promise<Record<string, string>> {
  const e = await ownEpisode(user, episodeId);
  const p = CAPTION_PLATFORMS.find((x) => x.key === platform);
  if (!p) throw new InputError("Pick YouTube or LinkedIn");
  const [s] = await db().select().from(series).where(eq(series.id, e.seriesId));
  if (!e.title.trim() && !e.mainIdea.trim() && !e.script.trim()) throw new InputError("Write a title, main idea or script first, so Claude knows what the episode is about");

  const fields = p.fields.map((f) => `"${f.key}": ${f.label} (at most ${f.max} characters${f.key === "tags" ? ", comma-separated" : ""})`).join("; ");
  const system = [
    `You write the ${p.label} text that goes with a short video. Write in the language of the episode below.`,
    p.key === "youtube"
      ? "Title: specific and curiosity-led, no clickbait, no emojis. Description: two or three short paragraphs on what the viewer learns, then a one-line call to follow the series. Tags: 8 to 15 search phrases."
      : "Post: a hook in the first line, then 3 to 6 short lines or bullets on the key point, a question to invite comments, and 3 to 5 hashtags at the end. Plain, confident, no hype.",
    `Reply with only a JSON object with these keys: ${fields}. No other text.`,
  ].join("\n");
  const prompt = [
    `Series: ${s?.name ?? ""}${s?.description ? ` (${s.description})` : ""}`,
    `Episode ${e.number}: ${e.title}`,
    e.mainIdea && `Main idea: ${e.mainIdea}`,
    e.script && `Script:\n${e.script.slice(0, 12_000)}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const { text } = await runClaude({ prompt, systemPrompt: system, maxTurns: 1, effort: "low" });
  const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(json) as Record<string, unknown>;
  } catch {
    throw new InputError("Claude's draft didn't come back in the right shape. Try again.");
  }
  return Object.fromEntries(p.fields.map((f) => [f.key, typeof parsed[f.key] === "string" ? (parsed[f.key] as string).slice(0, f.max) : ""]));
}
