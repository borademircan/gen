import "server-only";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { episodeContent, getEpisode } from "@/lib/calendar";
import { episodeText, type EpisodeFileNote } from "@/lib/episode-text";
import { filesOf, place, safeName, type DownloadFile, type Row } from "@/lib/downloads";
import { InputError } from "@/lib/generations";

const { series, generations } = schema;

const ROLE_DIR = { video: "Video", thumbnail: "Thumbnail", voice: "Voice", other: "Other" } as const;

/**
 * The newest finished library item made from each design (its PNG export) or Studio video (its
 * render), by this person. `field` is the input that names the source: designId or studioProjectId.
 */
async function latestMadeFrom(user: User, field: "designId" | "studioProjectId", ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const source = sql<string>`${generations.inputs}->>${field}`;
  const rows = await db()
    .select({ id: generations.id, source })
    .from(generations)
    .where(and(eq(generations.userId, user.id), eq(generations.status, "succeeded"), inArray(source, ids)))
    .orderBy(desc(generations.createdAt));
  const out = new Map<string, string>();
  for (const r of rows) if (!out.has(r.source)) out.set(r.source, r.id);
  return out;
}

/**
 * Everything an episode is made of, for one zip: its text as Markdown at the top, and each linked
 * item's files in a folder for its role (Video, Thumbnail, Voice, Other). Designs come as their
 * latest PNG export and Studio videos as their latest render. Only the episode's owner gets it.
 */
export async function episodeDownload(user: User, episodeId: string): Promise<{ name: string; files: DownloadFile[] }> {
  const episode = await getEpisode(user, episodeId);
  if (!episode) throw new InputError("Episode not found");
  const [[s], content] = await Promise.all([
    db().select({ name: series.name }).from(series).where(eq(series.id, episode.seriesId)),
    episodeContent(user, episode.id),
  ]);

  const [exports, renders] = await Promise.all([
    latestMadeFrom(user, "designId", content.designs.map((d) => d.id)),
    latestMadeFrom(user, "studioProjectId", content.studio.map((p) => p.id)),
  ]);
  const rows = await filesOf(user, [...content.generations.map((g) => g.id), ...exports.values(), ...renders.values()]);

  const name = safeName(`Ep ${episode.number}${episode.title ? ` - ${episode.title}` : ""}`, "episode");
  const root = `${name}/`;
  const files: DownloadFile[] = [];
  const notes: EpisodeFileNote[] = [];
  for (const item of content.items) {
    const dir = `${root}${ROLE_DIR[item.role]}/`;
    let source: string | undefined;
    let label: string;
    let missing: string;
    if (item.kind === "generation") {
      const g = content.generations.find((x) => x.id === item.id);
      source = item.id;
      label = g?.prompt || g?.modelName || "Library item";
      missing = "not finished yet";
    } else if (item.kind === "design") {
      source = exports.get(item.id);
      label = content.designs.find((x) => x.id === item.id)?.name || "Design";
      missing = "not exported yet (export it from Designs to include it)";
    } else {
      source = renders.get(item.id);
      label = content.studio.find((x) => x.id === item.id)?.name || "Studio video";
      missing = "not rendered yet (render it in Video studio to include it)";
    }
    // Designs and Studio videos are named after themselves, not after their export's prompt.
    const mine: Row[] = rows.filter((r) => r.id === source).map((r) => ({ ...r, label }));
    const placed = place(dir, mine);
    files.push(...placed);
    notes.push({ role: ROLE_DIR[item.role], label, paths: placed.map((f) => f.path.slice(root.length)), missing: placed.length ? undefined : missing });
  }

  files.unshift({ path: `${root}${name}.md`, text: episodeText(episode, s?.name ?? "", notes) });
  return { name, files };
}
