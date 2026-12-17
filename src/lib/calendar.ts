import "server-only";
import { and, asc, eq, inArray, max } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { DAY, EPISODE_STATUSES, SERIES_COLORS } from "@/lib/calendar-shared";
import { InputError } from "@/lib/generations";

// The content calendar: your series and their episodes. Each person sees and edits their own.

const { series, episodes } = schema;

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
  return rows.map((s) => ({
    id: s.id,
    name: s.name,
    description: s.description,
    color: s.color,
    episodes: eps.filter((e) => e.seriesId === s.id).map(episodeView),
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
});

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
  const f = check(episodeFields.partial(), body);
  if (f.seriesId && f.seriesId !== e.seriesId) await ownSeries(user, f.seriesId);
  const [next] = await db()
    .update(episodes)
    .set({ ...f, ...(f.title !== undefined ? { title: f.title.trim() } : {}), updatedAt: new Date() })
    .where(eq(episodes.id, e.id))
    .returning();
  return episodeView(next);
}

export async function deleteEpisode(user: User, id: unknown): Promise<void> {
  const e = await ownEpisode(user, id);
  await db().delete(episodes).where(eq(episodes.id, e.id));
}
