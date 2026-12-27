import "server-only";
import type { User } from "@/db/schema";
import { listSeries } from "@/lib/calendar";
import type { EpisodeOption } from "./test-form";

/** The calendar's episodes, as the form offers them. */
export async function episodeOptions(user: User): Promise<EpisodeOption[]> {
  return (await listSeries(user)).flatMap((s) => s.episodes.map((e) => ({ id: e.id, label: e.title || `Episode ${e.number}`, series: s.name, publishOn: e.publishOn })));
}

