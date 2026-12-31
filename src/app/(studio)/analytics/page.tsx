import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { analytics, type AccountStats, type StatsPost } from "@/lib/social/stats";
import { addDays, followerLine, latest, total } from "@/lib/social/numbers";
import { SOCIAL, type DayMetrics } from "@/lib/social/shared";
import { cn, EmptyState, Icon, Notice, PageHeader, Panel, SubTabs, Tabs, type IconName } from "@/components/ui";
import { DayChart, LineChart, shortDay, Spark, type Point } from "./chart";
import { ImportLinkedIn } from "./import-linkedin";

const RANGES = [7, 28, 90];
const PLATFORMS = ["instagram", "youtube", "tiktok", "linkedin"] as const;
type Platform = (typeof PLATFORMS)[number];
type Days = AccountStats["days"];
type Metric = { key: keyof DayMetrics; label: string; icon: IconName; show?: (v: number) => string };

const count = (v: number) => v.toLocaleString("en-US");
const n = (v: number | undefined) => (v === undefined ? "—" : count(v));
const time = (min: number) => (min < 60 ? `${Math.round(min)} min` : `${count(Math.round(min / 6) / 10)} h`);

/** What each platform counts per day. The first one is its headline. */
const METRICS: Record<Platform, Metric[]> = {
  instagram: [
    { key: "views", label: "Views", icon: "eye" },
    { key: "interactions", label: "Interactions", icon: "heart" },
    { key: "profileViews", label: "Profile visits", icon: "user" },
    { key: "linkTaps", label: "Link taps", icon: "link" },
  ],
  youtube: [
    { key: "views", label: "Views", icon: "eye" },
    { key: "watchMin", label: "Watch time", icon: "clock", show: time },
    { key: "interactions", label: "Interactions", icon: "heart" },
    { key: "newFollowers", label: "New subscribers", icon: "plus" },
  ],
  tiktok: [
    { key: "views", label: "Views", icon: "eye" },
    { key: "interactions", label: "Interactions", icon: "heart" },
    { key: "profileViews", label: "Profile visits", icon: "user" },
    { key: "newFollowers", label: "New followers", icon: "plus" },
  ],
  linkedin: [
    { key: "views", label: "Impressions", icon: "eye" },
    { key: "interactions", label: "Engagements", icon: "heart" },
    { key: "newFollowers", label: "New followers", icon: "plus" },
  ],
};

const FRESH: Record<Platform, string> = {
  instagram: "Fetched once a day. A day can be up to two days behind.",
  youtube: "Fetched once a day. YouTube splits views by day a few days late, so the newest ones come from the videos' own counters. Watch time, interactions and new subscribers wait for YouTube.",
  tiktok: "Fetched once a day. TikTok gives each day one or two days late, and profile visits only for registered business accounts.",
  linkedin: "As fresh as the last file imported.",
};

const shown = (m: Metric, v: number | undefined) => (v === undefined ? "—" : (m.show ?? count)(v));
const isPlatform = (v: unknown): v is Platform => PLATFORMS.some((p) => p === v);

/** The days of the period, up to today. */
function period(range: number): string[] {
  const today = new Date().toISOString().slice(0, 10);
  return Array.from({ length: range }, (_, i) => addDays(today, i + 1 - range));
}

/** Every day of the period, with a gap where Gen has no numbers. */
function series(days: Days, range: number, key: keyof DayMetrics): Point[] {
  const known = new Map(days.map((d) => [d.day, d.metrics[key]]));
  // Views without a day yet stand on the day they were counted, marked with the days they can be from.
  const late = key === "views" ? days.findLast((d) => d.metrics.lateViews !== undefined) : undefined;
  const split = days.findLast((d) => d.metrics.views !== undefined)?.day;
  return period(range).map((day) => {
    if (!late?.metrics.lateViews || day !== late.day) return { day, value: known.get(day) };
    const since = split && split < day ? addDays(split, 1) : day;
    return { day, value: (known.get(day) ?? 0) + late.metrics.lateViews, since };
  });
}

const link = (tab: string, days: number, metric?: string) => `/analytics?${new URLSearchParams({ tab, days: String(days), ...(metric ? { metric } : {}) })}`;

export default async function AnalyticsPage({ searchParams }: PageProps<"/analytics">) {
  const user = await requireUser();
  const asked = await searchParams;
  const range = RANGES.find((r) => String(r) === asked.days) ?? 28;
  const tab = isPlatform(asked.tab) ? asked.tab : "overview";
  const metric = typeof asked.metric === "string" ? asked.metric : undefined;
  const accounts = await analytics(user.id, range);
  const mine = accounts.filter((a) => a.platform === tab);
  return (
    <div>
      <PageHeader icon="chart" eyebrow="Manage" title="Analytics" description="How your posts do on Instagram, YouTube, TikTok and LinkedIn. Days are in UTC." actions={<></>} className="mb-5" />
      <div className="mb-(--space-section) flex flex-wrap items-center justify-between gap-3">
        <Tabs label="Platform" className="max-sm:[&>a]:px-2" value={tab} items={[{ value: "overview", label: "Overview", href: link("overview", range) }, ...PLATFORMS.map((p) => ({ value: p, label: SOCIAL[p].label, href: link(p, range) }))]} />
        <SubTabs label="Period" value={String(range)} items={RANGES.map((r) => ({ value: String(r), label: `${r} days`, href: link(tab, r, metric) }))} />
      </div>
      {tab === "overview" ? (
        <Overview accounts={accounts} range={range} />
      ) : mine.length ? (
        <div className="space-y-(--space-section)">
          {mine.map((a) => (
            <Account key={a.account} stats={a} platform={tab} range={range} metric={metric} />
          ))}
        </div>
      ) : (
        <EmptyState icon="chart" title={`${SOCIAL[tab].label} isn't connected`} action={<KeysLink>Connect it in Settings</KeysLink>} />
      )}
    </div>
  );
}

const KeysLink = ({ children }: { children: string }) => (
  <Link href="/keys?tab=accounts#posting" className="text-accent-strong hover:underline">
    {children}
  </Link>
);

// ---------- Overview ----------

function Overview({ accounts, range }: { accounts: AccountStats[]; range: number }) {
  const cards = PLATFORMS.flatMap((p): { p: Platform; a: AccountStats | undefined }[] => {
    const own = accounts.filter((a) => a.platform === p);
    return own.length ? own.map((a) => ({ p, a })) : [{ p, a: undefined }];
  });
  const posts = accounts.flatMap((a) => a.posts);
  return (
    <div className="@container space-y-4">
      <div className="grid gap-4 @2xl:grid-cols-2 @5xl:grid-cols-4">
        {cards.map(({ p, a }) => (
          <Summary key={`${p}:${a?.account}`} platform={p} stats={a} range={range} />
        ))}
      </div>
      <Posts posts={posts} title="Best posts everywhere" subtitle="By views since each went out. Each platform counts a view its own way; LinkedIn's are impressions." limit={10} platforms />
    </div>
  );
}

function Summary({ platform, stats: a, range }: { platform: Platform; stats: AccountStats | undefined; range: number }) {
  const [head, ...rest] = METRICS[platform];
  const ready = a?.updatedAt;
  return (
    <Link href={link(platform, range)} className="flex flex-col rounded-card border border-line bg-surface-2 p-(--space-card) shadow-card transition-colors hover:border-line-strong">
      <span className="flex items-center justify-between gap-3">
        <span className="min-w-0 truncate text-lead font-medium text-ink">
          {SOCIAL[platform].label} <span className="text-body font-normal text-ink-muted">{a?.name}</span>
        </span>
        <Icon name="chevronRight" className="size-4 shrink-0 text-ink-muted" />
      </span>
      {ready ? (
        <>
          <span className="mt-4 flex flex-wrap items-baseline gap-x-2">
            <span className="font-mono text-headline font-medium tabular-nums text-ink">{shown(head, total(a.days, head.key))}</span>
            <span className="text-body text-ink-muted">{head.label.toLowerCase()}</span>
          </span>
          <span className="mt-3 block">
            <Spark points={series(a.days, range, head.key)} />
          </span>
          <span className="mt-4 grid grid-cols-2 gap-3">
            <Fact label={platform === "youtube" ? "Subscribers" : "Followers"} value={n(latest(a.days, "followers")?.followers)} />
            <Fact label={rest[0].label} value={shown(rest[0], total(a.days, rest[0].key))} />
          </span>
        </>
      ) : (
        <span className="mt-4 text-body text-ink-muted">{!a ? "Not connected" : platform === "linkedin" ? "No numbers yet. Import LinkedIn's export file." : "The first numbers are on their way."}</span>
      )}
      {a?.error && (
        <span className="mt-4 flex items-center gap-2 text-caption text-warning">
          <Icon name="warning" className="size-4 shrink-0" />
          {a.error}
        </span>
      )}
    </Link>
  );
}

const Fact = ({ label, value }: { label: string; value: string }) => (
  <span className="block">
    <span className="block text-caption text-ink-muted">{label}</span>
    <span className="block font-mono text-lead tabular-nums text-ink">{value}</span>
  </span>
);

// ---------- One platform ----------

function Account({ stats: a, platform, range, metric }: { stats: AccountStats; platform: Platform; range: number; metric?: string }) {
  const metrics = METRICS[platform];
  const picked = metrics.find((m) => m.key === metric) ?? metrics[0];
  const reached = latest(a.days, "reached");
  const followers = latest(a.days, "followers")?.followers;
  const old = platform === "instagram" && a.posts.some((p) => p.metrics.views === undefined);
  return (
    <section className="space-y-4" aria-label={SOCIAL[platform].label}>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h2 className="text-title font-medium text-ink">{a.name || SOCIAL[platform].label}</h2>
          {a.updatedAt && (
            <p className="mt-1 text-body text-ink-muted">
              <b className="font-medium text-ink">{n(followers)}</b> {platform === "youtube" ? "subscribers" : "followers"}
              {reached?.reached !== undefined && (
                <>
                  {" · "}
                  <b className="font-medium text-ink">{n(reached.reached)}</b> people reached{reached.reachedDays ? ` in ${reached.reachedDays} ${reached.reachedDays === 1 ? "day" : "days"}` : ""}
                </>
              )}
            </p>
          )}
        </div>
        {platform === "linkedin" && <ImportLinkedIn />}
      </div>

      {a.error && (
        <Notice tone="warning" title={a.error}>
          {a.error.includes("allowed") ? "Add the permission instagram_manage_insights to your Meta app's configuration, then press Connect again " : "Gen tries again by itself. If it stays, press Connect again "}
          <KeysLink>in Settings</KeysLink>.
        </Notice>
      )}

      {!a.updatedAt ? (
        !a.error && (
          <EmptyState icon="chart" title={platform === "linkedin" ? "No LinkedIn numbers yet" : "The first numbers are on their way"}>
            {platform === "linkedin" ? "On LinkedIn's Content analytics page press Export, then import the file here. An agent connected to Gen can do both for you." : "Gen fetches them within a few minutes of connecting."}
          </EmptyState>
        )
      ) : (
        <>
          <div className="overflow-hidden rounded-card border border-line bg-surface-2 shadow-card">
            <nav aria-label="Number shown in the chart" className={cn("grid grid-cols-2 gap-px border-b border-line bg-line", metrics.length === 3 ? "sm:grid-cols-3" : "xl:grid-cols-4")}>
              {metrics.map((m, i) => {
                const active = m === picked;
                return (
                  <Link
                    key={m.key}
                    href={link(platform, range, m.key)}
                    scroll={false}
                    aria-current={active ? "true" : undefined}
                    className={cn("relative p-(--space-card) transition-colors", active ? "bg-surface-3" : "bg-surface-2 hover:bg-surface-3/60", metrics.length === 3 && i === 2 && "col-span-2 sm:col-span-1")}
                  >
                    {active && <span aria-hidden="true" className="absolute inset-x-0 top-0 h-0.5 bg-accent" />}
                    <span className={cn("flex items-center gap-2 text-body", active ? "text-ink" : "text-ink-muted")}>
                      <Icon name={m.icon} className="size-4 shrink-0" />
                      {m.label}
                    </span>
                    <span className="mt-2 block font-mono text-headline font-medium tabular-nums text-ink">{shown(m, total(a.days, m.key))}</span>
                  </Link>
                );
              })}
            </nav>
            <div className="p-(--space-card)">
              <DayChart points={series(a.days, range, picked.key)} show={picked.show ?? count} label={`${picked.label} per day`} />
              <p className="mt-4 text-caption text-ink-muted">
                {FRESH[platform]} Updated {a.updatedAt.toISOString().slice(0, 16).replace("T", " ")} UTC.
                {a.days.length > 0 && a.days.length < range && ` Gen has ${a.days.length} of these ${range} days.`}
              </p>
            </div>
          </div>
          <Followers days={a.days} platform={platform} range={range} />
          <Posts
            posts={a.posts}
            title="Best posts"
            subtitle={`By ${metrics[0].label.toLowerCase()} since each went out, from the latest ${a.posts.length}.${old ? " Instagram gives only likes and comments for posts from before the account was professional." : ""}`}
            views={metrics[0].label}
            interactions={platform === "linkedin" ? "Engagements" : undefined}
            limit={20}
          />
        </>
      )}
    </section>
  );
}

function Followers({ days, platform, range }: { days: Days; platform: Platform; range: number }) {
  const line = followerLine(days);
  const points = period(range).map((day) => ({ day, value: line.get(day) }));
  const known = points.filter((p) => p.value !== undefined);
  if (!known.length) return null;
  const change = known[known.length - 1].value! - known[0].value!;
  const word = platform === "youtube" ? "Subscribers" : "Followers";
  const how =
    platform === "linkedin" ? "Worked out from the latest total and each day's new followers. LinkedIn's file doesn't say who left." : `Worked out from today's total and who ${platform === "youtube" ? "subscribed" : "followed"} and left each day.`;
  return (
    <Panel title={word} subtitle={known.length > 1 ? `${change ? `${change > 0 ? "+" : ""}${count(change)}` : "No change"} since ${shortDay(known[0].day)}. ${how}` : "Gen adds a day each time it fetches."}>
      <LineChart points={points} show={count} label={`${word} per day`} />
    </Panel>
  );
}

// ---------- Posts ----------

const COLUMNS: { key: keyof StatsPost["metrics"]; label: string; show?: (v: number) => string }[] = [
  { key: "reached", label: "Reached" },
  { key: "likes", label: "Likes" },
  { key: "comments", label: "Comments" },
  { key: "shares", label: "Shares" },
  { key: "saves", label: "Saves" },
  { key: "interactions", label: "Interactions" },
  { key: "avgWatchS", label: "Avg. watch", show: (v) => `${v}s` },
];

function Posts({ posts, title, subtitle, limit, views = "Views", interactions = "Interactions", platforms }: { posts: StatsPost[]; title: string; subtitle: string; limit: number; views?: string; interactions?: string; platforms?: boolean }) {
  // Ones without a view count go last, by their likes.
  const best = [...posts].sort((x, y) => (y.metrics.views ?? -1) - (x.metrics.views ?? -1) || (y.metrics.likes ?? 0) - (x.metrics.likes ?? 0)).slice(0, limit);
  if (!best.length) return null;
  // Only columns this platform has numbers for. The sum is shown only where its parts aren't known.
  const has = (key: keyof StatsPost["metrics"]) => best.some((p) => p.metrics[key] !== undefined);
  const columns = COLUMNS.filter((c) => (platforms ? c.key === "interactions" : has(c.key) && (c.key !== "interactions" || !has("likes"))));
  const cell = "py-2.5 pr-(--space-card) text-right font-mono tabular-nums whitespace-nowrap";
  return (
    <Panel title={title} subtitle={subtitle} bodyClassName="px-0 pt-3 pb-2">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-body">
          <thead className="text-caption text-ink-muted">
            <tr>
              <th className="py-2 pr-4 pl-(--space-card) font-normal">Post</th>
              {[views, ...columns.map((c) => (c.key === "interactions" ? interactions : c.label))].map((h) => (
                <th key={h} className="py-2 pr-(--space-card) text-right font-normal whitespace-nowrap">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {best.map((p) => {
              const name = p.episode?.title || p.title || p.kind;
              return (
                <tr key={`${p.platform}:${p.remoteId}`} className="border-t border-line transition-colors hover:bg-white/[0.03]">
                  <td className="w-full max-w-0 min-w-48 py-2.5 pr-4 pl-(--space-card)">
                    {p.url ? (
                      <a href={p.url} target="_blank" rel="noreferrer" className="block truncate text-ink hover:text-accent-strong hover:underline">
                        {name}
                      </a>
                    ) : (
                      <span className="block truncate text-ink">{name}</span>
                    )}
                    <span className="text-caption text-ink-muted">
                      {[...(platforms ? [SOCIAL[p.platform].label] : []), p.kind, p.postedAt.toISOString().slice(0, 10)].filter(Boolean).join(" · ")}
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
                  <td className={cn(cell, "text-ink")}>{n(p.metrics.views)}</td>
                  {columns.map((c) => {
                    const v = p.metrics[c.key];
                    return (
                      <td key={c.key} className={cn(cell, "text-ink-muted")}>
                        {v === undefined ? "—" : (c.show ?? count)(v)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
