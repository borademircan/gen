import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { listStudioProjects } from "@/lib/studio";
import { timecode, totalLength } from "@/lib/studio-timeline";
import { NewProjectButton } from "./new-project-button";

// Studio: videos edited from library clips, images, color screens and title cards.
export default async function StudioListPage() {
  const user = await requireUser();
  const projects = await listStudioProjects(user);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Studio</h2>
          <p className="text-sm text-white/60">
            Put library clips, images, color screens and title cards in order, add transitions between them, trim to the frame, and render one video.
          </p>
        </div>
        <NewProjectButton />
      </div>
      {projects.length === 0 ? (
        <p className="text-sm text-white/40">No Studio videos yet.</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((p) => (
            <li key={p.id}>
              <Link href={`/studio/${p.id}`} className="block space-y-2 rounded-xl border border-white/10 bg-white/5 p-4 hover:border-white/30">
                <p className="font-medium">{p.name}</p>
                <p className="text-xs text-white/40">
                  {p.timeline.scenes.length} scene{p.timeline.scenes.length === 1 ? "" : "s"} · {timecode(totalLength(p.timeline))} · {p.timeline.ratio} · edited{" "}
                  {new Date(p.updatedAt).toLocaleString()}
                </p>
                {p.timeline.scenes.length > 0 && (
                  <div className="flex h-2 overflow-hidden rounded-full bg-white/10">
                    {p.timeline.scenes.map((s) => (
                      <span
                        key={s.id}
                        style={{ flex: s.d, background: s.type === "color" || s.type === "text" ? s.color : s.type === "video" ? "#3C3489" : s.type === "gen" ? "#7F77DD" : "#993556" }}
                        className="border-r border-black/40"
                      />
                    ))}
                  </div>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
