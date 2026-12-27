import "server-only";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { CAPTION_PLATFORMS, DAY, DEFAULT_PLATFORMS, EPISODE_STATUSES, PLATFORM_KEYS, SERIES_COLORS, VERSION_CHANNELS, fieldProblem, platformOf, roleFor, tagList, type Captions, type EpisodeItemKind, type ItemRole } from "@/lib/calendar-shared";
import { runClaude } from "@/lib/claude-cli";
import { designImageUrls, designsByIds, type Design } from "@/lib/design";
import { listGenerations, type GenerationView } from "@/lib/generations";
import { studioCovers, studioProjectsByIds, type StudioCover } from "@/lib/studio";
import { InputError } from "@/lib/generations";
import { ACTIVE, isPostPlatform } from "@/lib/social/shared";

// The content calendar: your series and their episodes. Each person sees and edits their own.

const { series, episodes, episodeItems, generations, socialPosts } = schema;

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
  /** Where it's posted (platform keys), in order. */
  platforms: string[];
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
  platforms: (e.platforms ?? []).filter((k) => PLATFORM_KEYS.includes(k)),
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
  // Up to three problems at once, so a fix can cover them all.
  const messages = [...new Set(r.error.issues.map((i) => i.message))].slice(0, 3);
  throw new InputError(messages.join("; ") || "Check the fields and try again");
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
  platforms: z.array(z.enum(PLATFORM_KEYS as [string, ...string[]], { message: "Unknown platform" })).max(PLATFORM_KEYS.length),
  // Each platform's fields, checked against that platform's limits (calendar-shared.ts fieldProblem).
  // Unknown platforms or fields name the right ones, so the assistant can fix its call.
  captions: z.record(z.string(), z.record(z.string(), z.string())).superRefine((c, ctx) => {
    for (const [key, fields] of Object.entries(c)) {
      const p = platformOf(key);
      if (!p) {
        ctx.addIssue({ code: "custom", message: `Unknown platform "${key}". Platforms: ${PLATFORM_KEYS.join(", ")}` });
        continue;
      }
      for (const [k, v] of Object.entries(fields)) {
        const f = p.fields.find((x) => x.key === k);
        if (!f) ctx.addIssue({ code: "custom", message: `${p.label} has no "${k}" field. Its fields: ${p.fields.map((x) => x.key).join(", ")}` });
        else {
          const problem = fieldProblem(p, f, v);
          if (problem) ctx.addIssue({ code: "custom", message: problem });
        }
      }
    }
  }),
});

/** The captions to store: only the episode's platforms, only fields with text, tags tidied. */
function cleanCaptions(c: Record<string, Record<string, string | undefined> | undefined>, platforms: string[]): Captions {
  const out: Captions = {};
  for (const [platform, raw] of Object.entries(c)) {
    if (!platforms.includes(platform)) continue;
    const fields = Object.fromEntries(
      Object.entries(raw ?? {}).map(([k, v]) => [k, platformOf(platform)?.fields.find((f) => f.key === k)?.kind === "tags" && v ? tagList(v).join(", ") : v]),
    );
    const kept = Object.fromEntries(Object.entries(fields ?? {}).filter((x): x is [string, string] => Boolean(x[1]?.trim())));
    if (Object.keys(kept).length) out[platform] = kept;
  }
  return out;
}

/** A new episode at the end of a series (the next number), optionally on a day. */
export async function createEpisode(user: User, body: unknown): Promise<EpisodeView> {
  const f = check(episodeFields.pick({ seriesId: true, title: true, publishOn: true }).partial({ title: true, publishOn: true }), body);
  const s = await ownSeries(user, f.seriesId);
  const [prev] = await db().select({ number: episodes.number, platforms: episodes.platforms }).from(episodes).where(eq(episodes.seriesId, s.id)).orderBy(desc(episodes.number)).limit(1);
  const [e] = await db()
    .insert(episodes)
    // A new episode goes where the series' last one went.
    .values({ seriesId: s.id, number: (prev?.number ?? 0) + 1, title: f.title?.trim() ?? "", publishOn: f.publishOn ?? null, platforms: prev?.platforms ?? DEFAULT_PLATFORMS })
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
  // Writing text for a platform the episode doesn't go to yet turns that platform on (at the end),
  // rather than dropping the text.
  if (captions && rest.platforms === undefined) {
    const current = e.platforms ?? [];
    const added = Object.keys(captions).filter((k) => !current.includes(k) && Object.values(captions[k] ?? {}).some((v) => v.trim()));
    if (added.length) rest.platforms = [...current, ...added];
  }
  const off = rest.platforms ? (e.platforms ?? []).filter((k) => isPostPlatform(k) && !rest.platforms!.includes(k)) : [];
  if (off.length) {
    const [going] = await db().select({ platform: socialPosts.platform }).from(socialPosts).where(and(eq(socialPosts.episodeId, e.id), inArray(socialPosts.platform, off.filter(isPostPlatform)), inArray(socialPosts.status, ACTIVE)));
    if (going) throw new InputError(`Cancel the ${platformOf(going.platform)?.label} post in its Posts tab first`);
  }
  const [next] = await db()
    .update(episodes)
    .set({
      ...rest,
      ...(rest.title !== undefined ? { title: rest.title.trim() } : {}),
      // Empty fields are dropped, so the stored captions hold only text.
      // Taking a platform off drops its text too.
      ...(captions !== undefined || rest.platforms !== undefined
        ? { captions: cleanCaptions(captions ?? e.captions ?? {}, rest.platforms ?? e.platforms ?? []) }
        : {}),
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
  // An item linked for several channels of one episode is still in that episode once.
  for (const r of rows) if (!(out[r.itemId] ??= []).includes(r.episodeId)) out[r.itemId].push(r.episodeId);
  return out;
}

/**
 * Links an item to an episode, or unlinks it. Designs and Studio videos must be yours; a library
 * item must be one you can see. The role comes from what the item is (roleFor).
 */
/** A channel an item can be for: a caption platform key, or "" for every channel. */
const channel = z.union([z.literal(""), z.enum([...PLATFORM_KEYS, ...VERSION_CHANNELS] as string[] as [string, ...string[]], { message: "Unknown channel" })]);

/**
 * Links an item to an episode (for every channel, or one: `platform`), unlinks it (on: false; with a
 * platform only that link, without one every link of the item), or moves a link to another channel
 * (`from`: the channel it's on now, `platform`: the new one).
 */
export async function setEpisodeItem(user: User, episodeId: unknown, body: unknown): Promise<void> {
  const e = await ownEpisode(user, episodeId);
  const f = check(z.object({ kind: z.enum(["generation", "design", "studio"]), id: uuid, on: z.boolean(), platform: channel.optional(), from: channel.optional() }), body);
  const same = and(eq(episodeItems.episodeId, e.id), eq(episodeItems.kind, f.kind), eq(episodeItems.itemId, f.id));
  if (!f.on) {
    await db()
      .delete(episodeItems)
      .where(f.platform !== undefined ? and(same, eq(episodeItems.platform, f.platform)) : same);
    return;
  }
  if (f.from !== undefined && f.platform !== undefined) {
    if (f.from === f.platform) return;
    // Already linked for the new channel too: the old link just goes.
    const [taken] = await db().select({ id: episodeItems.itemId }).from(episodeItems).where(and(same, eq(episodeItems.platform, f.platform)));
    if (taken) await db().delete(episodeItems).where(and(same, eq(episodeItems.platform, f.from)));
    else await db().update(episodeItems).set({ platform: f.platform }).where(and(same, eq(episodeItems.platform, f.from)));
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
  await db()
    .insert(episodeItems)
    .values({ episodeId: e.id, kind: f.kind, itemId: f.id, role, platform: f.platform ?? "" })
    .onConflictDoNothing();
}

/** A design's latest PNG export or a Studio video's latest render: its library result and its file. */
export type MadeFrom = { id: string; url: string | null; type: "image" | "video" | null };

export type EpisodeContent = {
  /** `platform`: the channel it's for, "" for every channel. */
  items: { kind: EpisodeItemKind; id: string; role: ItemRole; platform: string }[];
  generations: GenerationView[];
  designs: Design[];
  designImages: Record<string, string>;
  studio: { id: string; name: string; cover: StudioCover | null }[];
  /** Design or Studio video id → what it was last exported or rendered to; absent if never. */
  made: Record<string, MadeFrom>;
};

/**
 * The newest finished library item made from each design (its PNG export) or Studio video (its
 * render), by this person. `field` is the input that names the source: designId or studioProjectId.
 */
async function latestMadeFrom(user: User, field: "designId" | "studioProjectId", ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const source = sql<string>`${generations.inputs}->>${field}`;
  const rows = await db()
    .select({ id: generations.id, source, carousel: sql<string | null>`${generations.inputs}->>'carousel'` })
    .from(generations)
    .where(and(eq(generations.userId, user.id), eq(generations.status, "succeeded"), inArray(source, ids)))
    .orderBy(desc(generations.createdAt));
  const out = new Map<string, string>();
  // A Studio video's scene clips (a video carousel) aren't its rendered video.
  for (const r of rows) if (!out.has(r.source) && !r.carousel) out.set(r.source, r.id);
  return out;
}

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
  const [designImages, covers, exports, renders] = await Promise.all([
    designImageUrls(designs.map((d) => d.doc), true),
    studioCovers(user, studio),
    latestMadeFrom(user, "designId", designs.map((d) => d.id)),
    latestMadeFrom(user, "studioProjectId", studio.map((p) => p.id)),
  ]);
  const madeIds = [...exports.values(), ...renders.values()];
  const madeGens = madeIds.length ? await listGenerations({ ids: madeIds, limit: 200 }) : [];
  const made: Record<string, MadeFrom> = {};
  for (const [source, genId] of [...exports, ...renders]) {
    const a = madeGens.find((g) => g.id === genId)?.assets.find((x) => x.type === "image" || x.type === "video");
    made[source] = { id: genId, url: a?.url ?? null, type: a ? (a.type as "image" | "video") : null };
  }
  const present = new Set([...visible.map((g) => `generation:${g.id}`), ...designs.map((d) => `design:${d.id}`), ...studio.map((p) => `studio:${p.id}`)]);
  return {
    items: links.filter((l) => present.has(`${l.kind}:${l.itemId}`)).map((l) => ({ kind: l.kind as EpisodeItemKind, id: l.itemId, role: l.role as ItemRole, platform: l.platform })),
    generations: visible,
    designs,
    designImages,
    studio: studio.map((p) => ({ id: p.id, name: p.name, cover: covers[p.id] ?? null })),
    made,
  };
}

/**
 * Claude drafts one platform's caption from the episode's title, main idea and script (and the
 * series it's in). Returns the fields; nothing is saved until the person presses Save.
 */
export async function draftCaptions(user: User, episodeId: unknown, platform: unknown): Promise<Record<string, string>> {
  const e = await ownEpisode(user, episodeId);
  const p = CAPTION_PLATFORMS.find((x) => x.key === platform);
  if (!p) throw new InputError("Unknown platform");
  const [s] = await db().select().from(series).where(eq(series.id, e.seriesId));
  if (!e.title.trim() && !e.mainIdea.trim() && !e.script.trim()) throw new InputError("Write a title, main idea or script first, so Claude knows what the episode is about");

  const fields = p.fields
    .map((f) => `"${f.key}": ${f.label} (at most ${f.max} characters${f.kind === "tags" ? ", comma-separated, no #" : ""}${f.maxHashtags ? `, hashtags written in it with #, at most ${f.maxHashtags}` : ""}${f.kind === "url" ? ", a full https link or empty" : ""})`)
    .join("; ");
  const system = [
    `You write the ${p.label} text that goes with a short video. Write in the language of the episode below.`,
    p.guide,
    `Reply with only a JSON object with these keys: ${fields}. No other text.`,
  ].join("\n");
  const prompt = [
    `Series: ${s?.name ?? ""}${s?.description ? ` (${s.description})` : ""}`,
    `Episode ${e.number}: ${e.title}`,
    e.mainIdea && `Main idea: ${e.mainIdea}`,
    e.script && `Script:\n${e.script.slice(0, 12_000)}`,
    e.publishedUrl && `Published at: ${e.publishedUrl}`,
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
  return Object.fromEntries(
    p.fields.map((f) => {
      let v = typeof parsed[f.key] === "string" ? (parsed[f.key] as string).trim() : "";
      if (f.kind === "tags") v = tagList(v).join(", ");
      if (f.kind === "url" && !/^https?:\/\/\S+$/.test(v)) v = "";
      return [f.key, v.slice(0, f.max)];
    }),
  );
}

/** An episode's thumbnail: a library image, or a design (drawn in the browser from its layers). */
export type EpisodeThumb = { url: string } | { doc: Design["doc"] };

/**
 * Each episode's thumbnail (the one linked last), for the calendar, and the images its designs use.
 * Episodes with no thumbnail, or whose thumbnail was deleted, are left out.
 */
export async function episodeThumbs(user: User, episodeIds: string[]): Promise<{ thumbs: Record<string, EpisodeThumb>; designImages: Record<string, string> }> {
  if (!episodeIds.length) return { thumbs: {}, designImages: {} };
  const links = await db()
    .select()
    .from(episodeItems)
    .where(and(inArray(episodeItems.episodeId, episodeIds), eq(episodeItems.role, "thumbnail")))
    .orderBy(desc(episodeItems.addedAt));
  const ids = (k: EpisodeItemKind) => [...new Set(links.filter((l) => l.kind === k).map((l) => l.itemId))];
  const [gens, designs] = await Promise.all([ids("generation").length ? listGenerations({ ids: ids("generation"), limit: 200 }) : Promise.resolve([]), designsByIds(user, ids("design"))]);
  const thumbs: Record<string, EpisodeThumb> = {};
  for (const l of links) {
    if (thumbs[l.episodeId]) continue;
    if (l.kind === "design") {
      const d = designs.find((x) => x.id === l.itemId);
      if (d) thumbs[l.episodeId] = { doc: d.doc };
    } else if (l.kind === "generation") {
      const g = gens.find((x) => x.id === l.itemId && (!x.privateTo || x.privateTo === user.id));
      const a = g?.assets.find((x) => x.type === "image");
      if (a) thumbs[l.episodeId] = { url: a.url.startsWith("/media/") ? `${a.url}?w=800` : a.url };
    }
  }
  const used = designs.filter((d) => Object.values(thumbs).some((t) => "doc" in t && t.doc === d.doc));
  return { thumbs, designImages: used.length ? await designImageUrls(used.map((d) => d.doc), true) : {} };
}

/**
 * Turns platforms on or off for several episodes at once (on goes to the end of each list; off drops
 * that platform's text). Returns each episode's new list.
 */
export async function setEpisodePlatforms(user: User, body: unknown): Promise<{ id: string; number: number; title: string; platforms: string[] }[]> {
  const keys = z.array(z.enum(PLATFORM_KEYS as [string, ...string[]], { message: `Platforms: ${PLATFORM_KEYS.join(", ")}` }));
  const f = check(z.object({ episodeIds: z.array(uuid).min(1).max(200), on: keys.optional(), off: keys.optional() }), body);
  const out = [];
  for (const id of f.episodeIds) {
    const e = await ownEpisode(user, id);
    const platforms = [...(e.platforms ?? []).filter((k) => !f.off?.includes(k)), ...(f.on ?? []).filter((k) => !e.platforms?.includes(k) && !f.off?.includes(k))];
    const next = await updateEpisode(user, id, { platforms });
    out.push({ id: next.id, number: next.number, title: next.title, platforms: next.platforms });
  }
  return out;
}
