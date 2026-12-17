import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getEpisode, listSeries } from "@/lib/calendar";
import { EpisodeForm } from "./episode-form";

// One episode: its series, number, title, status, publish day, main idea and script.
export default async function EpisodePage({ params }: PageProps<"/calendar/episodes/[id]">) {
  const user = await requireUser();
  const { id } = await params;
  const episode = /^[0-9a-f-]{36}$/i.test(id) ? await getEpisode(user, id) : null;
  if (!episode) notFound();
  const series = await listSeries(user);
  return <EpisodeForm episode={episode} series={series.map((s) => ({ id: s.id, name: s.name, color: s.color }))} />;
}
