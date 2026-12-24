import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { analytics, type AccountStats } from "@/lib/social/stats";
import { SOCIAL, type DayMetrics } from "@/lib/social/shared";
import { cn, EmptyState, Notice, PageHeader, Panel, StatTile, SubTabs } from "@/components/ui";
import { ImportLinkedIn } from "./import-linkedin";

const RANGES = [7, 28, 90];
const n = (v: number | undefined) => (v === undefined ? "—" : v.toLocaleString("en-US"));
const short = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const total = (days: AccountStats["days"], key: keyof DayMetrics) => {
  const known = days.flatMap((d) => d.metrics[key] ?? []);
  return known.length ? known.reduce((a, b) => a + b, 0) : undefined;
};
const latest = (days: AccountStats["days"], key: keyof DayMetrics) => days.findLast((d) => d.metrics[key] !== undefined)?.metrics;

export default async function AnalyticsPage({ searchParams }: PageProps<"/analytics">) {
  const user = await requireUser();
  const asked = Number((await searchParams).days);
  const range = RANGES.includes(asked) ? asked : 28;
  const accounts = await analytics(user.id, range);
  return (
    <div>
      <PageHeader
        icon="chart"
        eyebrow="Manage"
        title="Analytics"
        description="How your posts do on Instagram, YouTube and LinkedIn. Instagram and YouTube are fetched once a day and can be a few days behind; LinkedIn is as fresh as the last file imported."
        actions={<SubTabs label="Period" value={String(range)} items={RANGES.map((r) => ({ value: String(r), label: `${r} days`, href: `/analytics?days=${r}` }))} />}
      />
      <div className="space-y-(--space-section)">
        {!accounts.some((a) => a.platform === "instagram") && (
          <EmptyState icon="chart" title="Instagram isn't connected" className="py-8" action={<Link href="/keys#posting" className="text-accent-strong hover:underline">Connect it on the Keys page</Link>} />
        )}
        {accounts.map((a) => (
          <Account key={`${a.platform}:${a.account}`} stats={a} range={range} />
        ))}
      </div>
    </div>
  );
}

function Account({ stats: a, range }: { stats: AccountStats; range: number }) {
  const linkedin = a.platform === "linkedin";
  const youtube = a.platform === "youtube";
  const watched = total(a.days, "watchMin");
  const { label } = SOCIAL[a.platform];
  const views = linkedin ? "Impressions" : "Views";
  const reached = latest(a.days, "reached");
  return (
    <section className="space-y-4" aria-label={label}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lead font-medium text-ink">
          {label} <span className="text-body font-normal text-ink-muted">{a.name}</span>
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          {a.updatedAt && <span className="text-caption text-ink-muted">Updated {a.updatedAt.toISOString().slice(0, 16).replace("T", " ")} UTC</span>}
          {linkedin && <ImportLinkedIn />}
        </div>
      </div>

      {a.error && (
        <Notice tone="warning" title={a.error}>
          {a.error.includes("allowed") ? "Add the permission instagram_manage_insights to your Meta app's configuration, then press Connect again " : "Gen tries again by itself. If it stays, press Connect again "}
          <Link href="/keys#posting" className="text-accent-strong hover:underline">
            on the Keys page
          </Link>
          .
        </Notice>
      )}

      {!a.updatedAt ? (
        !a.error && (
          <EmptyState icon="chart" title={linkedin ? "No LinkedIn numbers yet" : "The first numbers are on their way"} className="py-8">
            {linkedin ? "On LinkedIn's Content analytics page press Export, then import the file here. An agent connected to Gen can do both for you." : "Gen fetches them within a few minutes of connecting."}
          </EmptyState>
        )
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-4">
            <StatTile label={views} icon="eye" value={n(total(a.days, "views"))} />
            {youtube ? (
              <StatTile label="Watch time" icon="clock" value={watched === undefined ? "—" : `${n(Math.round(watched / 6) / 10)} h`} />
            ) : (
              <StatTile label="People reached" icon="user" value={n(reached?.reached)} caption={reached?.reachedDays ? `In ${reached.reachedDays} days` : undefined} />
            )}
            <StatTile label={linkedin ? "Engagements" : "Interactions"} icon="heart" value={n(total(a.days, "interactions"))} />
            <StatTile
              label={youtube ? "Subscribers" : "Followers"}
              icon="character"
              value={n(latest(a.days, "followers")?.followers)}
              caption={linkedin || youtube ? `${n(total(a.days, "newFollowers"))} new` : `${n(total(a.days, "profileViews"))} profile visits, ${n(total(a.days, "linkTaps"))} link taps`}
            />
          </div>
          <Panel title={`${views} per day`} subtitle={a.days.length && a.days.length < range ? `Gen has ${a.days.length} of these ${range} days` : undefined}>
            <Bars days={a.days} range={range} unit={views.toLowerCase()} />
          </Panel>
          <Posts stats={a} views={views} />
        </>
      )}
    </section>
  );
}

/** One bar a day. A day without numbers stays empty, which isn't the same as zero. */
function Bars({ days, range, unit }: { days: AccountStats["days"]; range: number; unit: string }) {
  const known = new Map(days.map((d) => [d.day, d.metrics.views]));
  const last = new Date(new Date().toISOString().slice(0, 10)).getTime();
  const all = Array.from({ length: range }, (_, i) => new Date(last - (range - 1 - i) * 86_400_000).toISOString().slice(0, 10));
  const max = Math.max(1, ...days.map((d) => d.metrics.views ?? 0));
  return (
    <div>
      <p className="mb-1 font-mono text-caption tabular-nums text-ink-muted">{n(max)}</p>
      <ul className="flex h-40 items-end gap-0.5 border-b border-line-strong" aria-label={`${unit} per day`}>
        {all.map((day) => {
          const v = known.get(day);
          const text = `${short(day)}: ${v === undefined ? "no numbers" : `${n(v)} ${unit}`}`;
          return (
            <li key={day} data-tip={text} className="group flex h-full min-w-0 flex-1 items-end justify-center">
              <span className="sr-only">{text}</span>
              {v ? <span aria-hidden="true" className="w-full max-w-6 rounded-t-[4px] bg-accent transition-colors group-hover:bg-accent-strong" style={{ height: `max(2px, ${(v / max) * 100}%)` }} /> : null}
            </li>
          );
        })}
      </ul>
      <div className="mt-1.5 flex justify-between text-caption text-ink-muted" aria-hidden="true">
        <span>{short(all[0])}</span>
        <span>{short(all[all.length - 1])}</span>
      </div>
    </div>
  );
}

function Posts({ stats: a, views }: { stats: AccountStats; views: string }) {
  const posts = [...a.posts].sort((x, y) => (y.metrics.views ?? -1) - (x.metrics.views ?? -1)).slice(0, 20);
  if (!posts.length) return null;
  const cell = "py-2 pr-4 text-right font-mono tabular-nums";
  const watched = posts.some((p) => p.metrics.avgWatchS);
  const heads = [views, "Reached", "Likes", "Comments", "Shares", "Saves", ...(watched ? ["Avg. watch"] : [])];
  return (
    <Panel title="Best posts" subtitle={`By ${views.toLowerCase()} since each went out, from the latest ${a.posts.length}`} bodyClassName="px-0 pt-2">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-body">
          <thead className="text-caption text-ink-muted">
            <tr>
              <th className="py-2 pr-4 pl-(--space-card) font-normal">Post</th>
              {heads.map((h) => (
                <th key={h} className="py-2 pr-4 text-right font-normal whitespace-nowrap">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {posts.map((p) => {
              const m = p.metrics;
              const title = p.episode?.title || p.title || p.kind;
              return (
                <tr key={p.remoteId} className="border-t border-line transition-colors hover:bg-white/[0.03]">
                  <td className="max-w-80 py-2 pr-4 pl-(--space-card)">
                    {p.url ? (
                      <a href={p.url} target="_blank" rel="noreferrer" className="block truncate text-ink hover:text-accent-strong hover:underline">
                        {title}
                      </a>
                    ) : (
                      <span className="block truncate text-ink">{title}</span>
                    )}
                    <span className="text-caption text-ink-muted">
                      {p.kind} · {p.postedAt.toISOString().slice(0, 10)}
                      {p.episode && (
                        <>
                          {" · "}
                          <Link href={`/calendar/episodes/${p.episode.id}`} className="hover:underline">
                            Episode
                          </Link>
                        </>
                      )}
                    </span>
                  </td>
                  {[m.views, m.reached, m.likes, m.comments, m.shares, m.saves].map((v, i) => (
                    <td key={i} className={cn(cell, i ? "text-ink-muted" : "text-ink")}>
                      {n(v)}
                    </td>
                  ))}
                  {watched && <td className={cn(cell, "text-ink-muted")}>{m.avgWatchS ? `${m.avgWatchS}s` : "—"}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
