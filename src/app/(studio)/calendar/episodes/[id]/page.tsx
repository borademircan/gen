import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { episodeContent, getEpisode, listSeries } from "@/lib/calendar";
import { publishingView } from "@/lib/social/posts";
import { EpisodeContent } from "./episode-content";
import { EpisodeForm } from "./episode-form";

// One episode: its fields, captions, and the library items, designs and Studio videos linked to it.
export default async function EpisodePage({ params }: PageProps<"/calendar/episodes/[id]">) {
  const user = await requireUser();
  const { id } = await params;
  const episode = /^[0-9a-f-]{36}$/i.test(id) ? await getEpisode(user, id) : null;
  if (!episode) notFound();
  const [series, content, publishing] = await Promise.all([listSeries(user), episodeContent(user, episode.id), publishingView(user, episode.id)]);
  return (
    <EpisodeForm
      episode={episode}
      series={series.map((s) => ({ id: s.id, name: s.name, color: s.color }))}
      content={<EpisodeContent episodeId={episode.id} content={content} />}
      publishing={publishing}
    />
  );
}
