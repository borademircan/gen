import Link from "next/link";
import { redirect } from "next/navigation";
import { and, count, desc, eq, inArray, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireUser } from "@/lib/auth";
import { spendSummary } from "@/lib/budget";
import { listGenerations, type GenerationView } from "@/lib/generations";
import { formatUsd } from "@/lib/pricing";
import { EmptyState, IconLink, IconTile, MediaCard, PageHeader, Panel, Spinner, StatTile, type IconName } from "@/components/ui";
import { RefreshWhenDone } from "./refresh-when-done";

const { generations } = schema;

/** What you can start from the dashboard, in menu order. */
const CREATE: { href: string; label: string; text: string; icon: IconName }[] = [
  { href: "/image", label: "Image", text: "A picture from a prompt", icon: "image" },
  { href: "/video", label: "Video", text: "A clip, from text or a frame", icon: "video" },
  { href: "/voice", label: "Voice", text: "A script read aloud", icon: "voice" },
  { href: "/music", label: "Music", text: "A track from a description", icon: "music" },
  { href: "/apps", label: "Apps", text: "One-click recipes", icon: "apps" },
  { href: "/canvas", label: "Canvas", text: "Chain steps into a flow", icon: "canvas" },
  { href: "/talk", label: "Talk", text: "A face that speaks your words", icon: "talk" },
  { href: "/avatars", label: "Avatars", text: "Talking avatars", icon: "avatar" },
];

const KIND_LABEL: Record<string, string> = { image: "Image", video: "Video", lipsync: "Talking clip" };
const IN_PROGRESS = ["queued", "running", "finalizing"] as const;

function cover(g: GenerationView) {
  const a = g.assets[0];
  if (!a) return { src: null, video: null };
  if (a.contentType.startsWith("video/")) return { src: null, video: a.url };
  if (a.contentType.startsWith("image/")) return { src: a.url, video: null };
  return { src: null, video: null };
}

function ago(iso: string) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export default async function HomePage({ searchParams }: PageProps<"/">) {
  // Old links to "/?character=<id>" meant the Image page, which now lives at /image.
  const { character } = await searchParams;
  if (typeof character === "string") redirect(`/image?character=${encodeURIComponent(character)}`);
  await requireUser();

  const shared = isNull(generations.privateTo);
  const [summary, recent, [{ total }], running] = await Promise.all([
    spendSummary(),
    listGenerations({ status: "succeeded", limit: 8 }),
    db()
      .select({ total: count() })
      .from(generations)
      .where(and(shared, eq(generations.status, "succeeded"), inArray(generations.kind, ["image", "video", "lipsync"]))),
    db()
      .select({ id: generations.id })
      .from(generations)
      .where(and(shared, inArray(generations.status, [...IN_PROGRESS])))
      .orderBy(desc(generations.createdAt))
      .limit(6),
  ]);
  const inProgress = running.length ? await listGenerations({ ids: running.map((r) => r.id) }) : [];

  return (
    <>
      <PageHeader
        icon="home"
        eyebrow="Home"
        title="What will you make today?"
        description="Start something new, pick up where you left off, and keep an eye on cost."
        actions={<IconLink href="/library" icon="assets" label="Open the library" tip="bottom" />}
      />

      <div className="space-y-(--space-section)">
        <section aria-label="Create" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {CREATE.map((c) => (
            <Link
              key={c.href}
              href={c.href}
              className="group flex items-center gap-3 rounded-card border border-line bg-surface-2/80 p-4 shadow-card transition-colors duration-(--dur-base) hover:border-line-strong hover:bg-surface-3/80"
            >
              <IconTile icon={c.icon} size="md" />
              <span className="min-w-0">
                <span className="block text-body font-medium text-ink">{c.label}</span>
                <span className="block truncate text-caption text-ink-muted">{c.text}</span>
              </span>
            </Link>
          ))}
        </section>

        <section aria-label="At a glance" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile label="Spent today" value={formatUsd(summary.todayMicros)} icon="clock" />
          <StatTile label="This month" value={formatUsd(summary.monthMicros)} icon="spend" caption={<Link href="/spend" className="hover:text-ink">See the breakdown</Link>} />
          <StatTile label="In progress" value={inProgress.length} icon="refresh" caption={inProgress.length ? `${formatUsd(summary.runningMicros)} estimated` : "Nothing running"} />
          <StatTile label="In the library" value={total.toLocaleString("en-US")} icon="assets" />
        </section>

        <div className="grid items-start gap-(--space-section) lg:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]">
          <Panel title="Recent creations" actions={<IconLink href="/library" icon="right" label="All in the library" size="sm" />}>
            {recent.length === 0 ? (
              <EmptyState icon="sparkles" title="Nothing made yet." className="py-8">
                Pick something to create above, or ask the assistant.
              </EmptyState>
            ) : (
              <ul className="grid grid-cols-2 gap-4 md:grid-cols-4">
                {recent.map((g) => {
                  const c = cover(g);
                  return (
                    <li key={g.id}>
                      <MediaCard
                        href={`/library/${g.id}`}
                        src={c.src}
                        title={g.prompt || g.modelName}
                        subtitle={`${KIND_LABEL[g.kind] ?? g.kind} · ${ago(g.createdAt)}`}
                        overlayText={false}
                        playable={Boolean(c.video)}
                      >
                        {c.video ? <video src={`${c.video}#t=0.5`} muted playsInline preload="metadata" className="size-full object-cover" /> : undefined}
                      </MediaCard>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>

          <Panel title="In progress">
            <RefreshWhenDone ids={inProgress.map((g) => g.id)} />
            {inProgress.length === 0 ? (
              <EmptyState icon="check" title="All done." className="py-6">
                New jobs show here while they run.
              </EmptyState>
            ) : (
              <ul className="space-y-3">
                {inProgress.map((g) => (
                  <li key={g.id}>
                    <Link href={`/library/${g.id}`} className="flex items-center gap-3 rounded-control p-1 transition-colors hover:bg-white/[0.05]">
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-control bg-surface-3">
                        <Spinner className="size-4 text-accent-strong" />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-body text-ink">{g.prompt || g.modelName}</span>
                        <span className="block truncate text-caption text-ink-muted">
                          {g.modelName} · {g.status === "queued" ? "queued" : "making"} · {ago(g.createdAt)}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
