import "server-only";
import { and, count, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { cache } from "react";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { listApps } from "@/lib/apps";
import { listAvatars } from "@/lib/avatars";
import { listCanvases } from "@/lib/canvases";
import { listCharacters } from "@/lib/characters";
import { episodeChoices, episodesOf } from "@/lib/calendar";
import { designImageUrls, listDesigns, type Design } from "@/lib/design";
import { filedFolders, filedIn, folderAndChildren, listProjects } from "@/lib/folders";
import { keyframeModel, listGenerations, listModels, type GenerationView, type LibraryFilters } from "@/lib/generations";
import { SUNO_MODEL_ID } from "@/lib/music";
import { secret } from "@/lib/secrets";
import { listStudioProjects, studioCovers, type StudioProject } from "@/lib/studio";
import { timecode, totalLength } from "@/lib/studio-timeline";
import { listThreePages, type ThreePage } from "@/lib/three/pages";
import { listRecentImages, listUploadedImages } from "@/lib/uploads";
import { latestVersions, listWebPages, type WebPage } from "@/lib/webpages/pages";
import type { ChatData, DeckData, DeckFilters, DeckWork, DeckModel, DeckView } from "./types";

const PAGE = 90;
const RANGE_DAYS: Record<string, number> = { today: 0, "7d": 7, "30d": 30 };
/** Gallery types that are library items; the rest (characters, boards…) open their own pages. */
export const GALLERY_TYPES = ["image", "video", "render", "lipsync", "voice", "music", "design", "studio", "three", "page"] as const;

function one(v: string | string[] | undefined) {
  return typeof v === "string" && v ? v : null;
}

/** The view and filters from the address bar: ?view=private|uploads, ?project=&folder=, ?type= &model= &status= &range= &q= &pages= */
export function readParams(sp: Record<string, string | string[] | undefined>): { view: DeckView; filters: DeckFilters; pages: number } {
  const v = one(sp.view);
  const project = one(sp.project);
  const view: DeckView =
    v === "private" ? { kind: "private" } : v === "uploads" ? { kind: "uploads" } : project ? { kind: "project", projectId: project, folderId: one(sp.folder) } : { kind: "all" };
  const type = one(sp.type);
  return {
    view,
    filters: {
      type: type && (GALLERY_TYPES as readonly string[]).includes(type) ? type : null,
      model: one(sp.model),
      status: one(sp.status) === "succeeded" || one(sp.status) === "failed" ? one(sp.status) : null,
      range: one(sp.range) && one(sp.range)! in RANGE_DAYS ? one(sp.range) : null,
      q: one(sp.q)?.trim().slice(0, 200) || null,
    },
    pages: Math.min(10, Math.max(1, Math.floor(Number(one(sp.pages)) || 1))),
  };
}

const deckModel = (m: Awaited<ReturnType<typeof listModels>>[number]): DeckModel => ({
  id: m.id,
  name: m.name,
  tier: m.tier,
  provider: m.provider,
  endpoint: m.endpoint,
  pricing: m.pricing,
  capabilities: m.capabilities,
});

export async function loadDeck(user: User, sp: Record<string, string | string[] | undefined>): Promise<DeckData> {
  const { view, filters, pages } = readParams(sp);

  const f: LibraryFilters = {};
  if (filters.type === "image" || filters.type === "video" || filters.type === "lipsync") f.kind = filters.type;
  if (filters.type === "voice") Object.assign(f, { kind: "tts", speechOnly: true });
  if (filters.type === "music") Object.assign(f, { kind: "tts", modelId: SUNO_MODEL_ID });
  if (filters.type === "render") Object.assign(f, { kind: "video", studioRenders: true });
  if (filters.model) f.modelId = filters.model;
  if (filters.status) f.status = filters.status as LibraryFilters["status"];
  if (filters.q) f.q = filters.q;
  if (filters.range) {
    const from = new Date();
    from.setUTCHours(0, 0, 0, 0);
    from.setUTCDate(from.getUTCDate() - RANGE_DAYS[filters.range]);
    f.from = from;
  }
  if (view.kind === "private") f.privateTo = user.id;
  if (view.kind === "project") f.folderId = view.folderId ?? view.projectId;

  const worksOnly = filters.type === "design" || filters.type === "studio" || filters.type === "three" || filters.type === "page";
  const [page, uploads, projects, names, chat, works] = await Promise.all([
    view.kind === "uploads" || worksOnly ? Promise.resolve({ items: [], more: false }) : loadPages(f, pages),
    view.kind === "uploads" ? listUploadedImages(user) : Promise.resolve([]),
    listProjects(user),
    usedModels(user),
    loadChatData(user.id),
    loadWorks(user, view, filters),
  ]);

  const genIds = page.items.map((g) => g.id);
  const designIds = works.works.filter((w) => w.kind === "design").map((w) => w.id);
  const studioIds = works.works.filter((w) => w.kind === "studio").map((w) => w.id);
  const [fg, fd, fs, eg, ed, es, choices] = await Promise.all([
    filedFolders("generation", genIds),
    filedFolders("design", designIds),
    filedFolders("studio", studioIds),
    episodesOf(user, "generation", genIds),
    episodesOf(user, "design", designIds),
    episodesOf(user, "studio", studioIds),
    episodeChoices(user),
  ]);
  const filed: Record<string, string[]> = {};
  for (const [kind, map] of [["generation", fg], ["design", fd], ["studio", fs]] as const) for (const [id, f] of Object.entries(map)) filed[`${kind}:${id}`] = f;
  const inEpisodes: Record<string, string[]> = {};
  for (const [kind, map] of [["generation", eg], ["design", ed], ["studio", es]] as const) for (const [id, f] of Object.entries(map)) inEpisodes[`${kind}:${id}`] = f;

  return { ...chat, view, filters, items: page.items, more: page.more, uploads, projects, modelNames: names, ...works, filed, episodeChoices: choices, inEpisodes };
}

/**
 * Your own work for a view: designs, Studio videos, 3D pages and webpages in All work, the ones filed in a
 * project or folder, everything you made private in Private, none in Uploads. Model, status and date filters are about library items, so
 * they hide these; search matches their names.
 */
async function loadWorks(user: User, view: DeckView, filters: DeckFilters): Promise<{ works: DeckWork[]; designImages: Record<string, string> }> {
  const none = { works: [], designImages: {} };
  if (view.kind === "uploads") return none;
  if (filters.model || filters.status || filters.range) return none;
  if (filters.type && filters.type !== "design" && filters.type !== "studio" && filters.type !== "three" && filters.type !== "page") return none;
  let designs: Design[];
  let studio: StudioProject[];
  // 3D pages and webpages aren't filed in projects.
  let three: ThreePage[] = [];
  let webPages: WebPage[] = [];
  if (view.kind === "project") ({ designs, studio } = await filedIn(user, await folderAndChildren(view.folderId ?? view.projectId)));
  else {
    const here = <T extends { isPrivate: boolean }>(all: T[]) => all.filter((x) => x.isPrivate === (view.kind === "private"));
    [designs, studio, three, webPages] = await Promise.all([listDesigns(user).then(here), listStudioProjects(user).then(here), listThreePages(user).then(here), listWebPages(user).then(here)]);
  }
  // Kinds the type filter doesn't have.
  let others = view.kind === "private" && !filters.type ? await otherPrivateWorks(user) : [];
  if (filters.type && filters.type !== "design") designs = [];
  if (filters.type && filters.type !== "studio") studio = [];
  if (filters.type && filters.type !== "three") three = [];
  if (filters.type && filters.type !== "page") webPages = [];
  const q = filters.q?.toLowerCase();
  if (q) {
    designs = designs.filter((d) => d.name.toLowerCase().includes(q));
    studio = studio.filter((p) => p.name.toLowerCase().includes(q));
    three = three.filter((t) => `${t.title} ${t.prompt}`.toLowerCase().includes(q));
    webPages = webPages.filter((p) => `${p.title} ${p.prompt}`.toLowerCase().includes(q));
    others = others.filter((w) => w.name.toLowerCase().includes(q));
  }
  const covers = await studioCovers(user, studio);
  const works: DeckWork[] = [
    ...designs.map((d) => ({ kind: "design" as const, id: d.id, name: d.name, updatedAt: d.updatedAt, doc: d.doc })),
    ...studio.map((p) => ({
      kind: "studio" as const,
      id: p.id,
      name: p.name,
      updatedAt: p.updatedAt,
      scenes: p.timeline.scenes.length,
      length: timecode(totalLength(p.timeline)),
      ratio: p.timeline.ratio,
      cover: covers[p.id] ?? null,
    })),
    ...three.map((t) => ({ kind: "three" as const, id: t.id, name: t.title || t.prompt.slice(0, 60), updatedAt: t.createdAt.toISOString(), status: t.status })),
    // One tile per page: its newest version, with its versions folded in.
    ...latestVersions(webPages).map((p) => ({ kind: "page" as const, id: p.id, name: p.title || p.prompt.slice(0, 60), updatedAt: p.createdAt.toISOString(), status: p.status, thumb: p.cover, versions: p.versions })),
    ...others,
  ].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { works, designImages: await designImageUrls(designs.map((d) => d.doc), true) };
}

/** What this person made private and has its own list elsewhere: boards, characters, avatars and uploaded pictures. */
async function otherPrivateWorks(user: User): Promise<DeckWork[]> {
  const [boards, characters, avatars, uploads] = await Promise.all([
    listCanvases(user),
    listCharacters(user),
    listAvatars(user),
    listUploadedImages(user, { privateOnly: true }),
  ]);
  return [
    ...boards.filter((b) => b.privateTo).map((b) => ({ kind: "board" as const, id: b.id, name: b.name, updatedAt: b.updatedAt.toISOString(), nodes: b.graph.nodes.length })),
    ...characters.filter((c) => c.isPrivate).map((c) => ({ kind: "character" as const, id: c.id, name: c.name, updatedAt: c.createdAt.toISOString(), picture: c.cover })),
    ...avatars.filter((a) => a.isPrivate).map((a) => ({ kind: "avatar" as const, id: a.id, name: a.name, updatedAt: a.createdAt.toISOString(), picture: a.portrait })),
    ...uploads.map((u) => ({ kind: "upload" as const, id: u.id, name: "Uploaded picture", updatedAt: u.createdAt, picture: u })),
  ];
}

/** Everything the chat box needs: models, characters, avatars, apps and recent pictures. Cached per request, so the layout and the home page share one load. */
export const loadChatData = cache(async (userId: string): Promise<ChatData> => {
  const [recentImages, image, video, talk, tts, chars, avatars, apps, kf] = await Promise.all([
    listRecentImages(16),
    listModels("image"),
    listModels("video"),
    listModels("lipsync"),
    listModels("tts"),
    listCharacters({ id: userId }),
    listAvatars({ id: userId }),
    listApps(),
    keyframeModel(),
  ]);

  return {
    recentImages,
    models: {
      image: image.map(deckModel),
      video: video.map(deckModel),
      talk: talk.map(deckModel),
      // Music (Suno) is made from the Music settings, not picked as a voice.
      tts: tts.filter((m) => m.id !== SUNO_MODEL_ID && (m.capabilities.voices?.length ?? 0) > 0).map(deckModel),
    },
    characters: chars.map((c) => ({ id: c.id, name: c.name, coverUrl: c.cover?.url ?? null, hasLora: c.hasLora, seedanceAssets: c.seedanceAssets })),
    avatars: avatars.map((a) => ({ id: a.id, name: a.name, portrait: a.portrait, voiceModelId: a.voiceModelId, voice: a.voice })),
    apps: apps.map((a) => ({ slug: a.slug, name: a.name, description: a.description })),
    keyframe: kf ? { pricing: kf.pricing } : null,
    sunoReady: Boolean(secret("SUNO_API_KEY")),
  };
});

/**
 * The models the Filters menu offers: only those with library items this person can see, most used
 * first, each with its count (a model with nothing made would only ever show an empty page).
 */
async function usedModels(user: User): Promise<DeckData["modelNames"]> {
  const { generations: g, models: m } = schema;
  const items = count(g.id);
  const rows = await db()
    .select({ id: m.id, name: m.name, kind: m.kind, items })
    .from(g)
    .innerJoin(m, eq(m.id, g.modelId))
    .where(and(inArray(g.kind, ["image", "video", "lipsync", "tts"]), or(isNull(g.privateTo), eq(g.privateTo, user.id))))
    .groupBy(m.id)
    .orderBy(desc(items), m.name);
  return rows;
}

/** The first `pages` pages of matches, and whether there are more after them. */
async function loadPages(filters: LibraryFilters, pages: number): Promise<{ items: GenerationView[]; more: boolean }> {
  const items: GenerationView[] = [];
  for (let i = 0; i < pages; i++) {
    const batch = await listGenerations({ ...filters, offset: i * PAGE, limit: PAGE + 1 });
    items.push(...batch.slice(0, PAGE).map(slim));
    if (batch.length <= PAGE) return { items, more: false };
  }
  return { items, more: true };
}

/** What a tile reads from a job's inputs. The rest (a Studio render's whole timeline, a design…) can be hundreds of KB a tile. */
const TILE_INPUTS = ["outputText", "providerProgress", "soundWarning"] as const;
const slim = (g: GenerationView): GenerationView => ({
  ...g,
  inputs: Object.fromEntries(TILE_INPUTS.filter((k) => k in g.inputs).map((k) => [k, g.inputs[k]])),
});
