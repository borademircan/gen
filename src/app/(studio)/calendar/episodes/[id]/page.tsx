import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { episodeContent, getEpisode, listSeries, type EpisodeContent as Content } from "@/lib/calendar";
import { publishingView } from "@/lib/social/posts";
import { EpisodeContent } from "./episode-content";
import { EpisodeForm } from "./episode-form";

/** The episode's picture: its thumbnail, or else its video's first frame. */
function coverOf(content: Content): string | null {
  for (const role of ["thumbnail", "video"])
    for (const i of content.items.filter((x) => x.role === role)) {
      const url = i.kind === "generation" ? content.generations.find((g) => g.id === i.id)?.assets.find((a) => a.type === "image" || a.type === "video")?.url : content.made[i.id]?.url;
      if (url?.startsWith("/media/")) return `${url}?w=800`;
    }
  return null;
}

// One episode: its idea and script, the media linked to it, and its post on each platform.
export default async function EpisodePage({ params }: PageProps<"/calendar/episodes/[id]">) {
  const user = await requireUser();
  const { id } = await params;
  const episode = /^[0-9a-f-]{36}$/i.test(id) ? await getEpisode(user, id) : null;
  if (!episode) notFound();
  const [series, content, publishing] = await Promise.all([listSeries(user), episodeContent(user, episode.id), publishingView(user, episode.id)]);
  const linked = (role: string) => content.items.some((i) => i.role === role);
  return (
    <EpisodeForm
      key={episode.id}
      episode={episode}
      series={series.map((s) => ({ id: s.id, name: s.name, color: s.color }))}
      cover={coverOf(content)}
      has={{ video: linked("video"), thumbnail: linked("thumbnail") }}
      content={<EpisodeContent episodeId={episode.id} content={content} platforms={episode.platforms} />}
      publishing={publishing}
    />
  );
}
