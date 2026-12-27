import Link from "next/link";
import { EmptyState, PageHeader, cn } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { episodeThumbs, listSeries } from "@/lib/calendar";
import { MONTH, missingParts, monthLabel, shiftMonth, today } from "@/lib/calendar-shared";
import { GridView, MonthView, SeriesBoard, SeriesButton, TestBadgesProvider } from "./calendar-views";
import { testBadges } from "@/lib/ab-tests";

// Calendar: your series and their episodes, on a month grid (by publish day), as a board (by series),
// or as a three-across grid of thumbnails like an Instagram profile.
type View = "month" | "series" | "grid";
export default async function CalendarPage({ searchParams }: PageProps<"/calendar">) {
  const user = await requireUser();
  const sp = await searchParams;
  const view: View = sp.view === "series" || sp.view === "grid" ? sp.view : "month";
  const month = typeof sp.month === "string" && MONTH.test(sp.month) ? sp.month : today().slice(0, 7);
  const missing = sp.missing === "1";
  const [all, badges] = await Promise.all([listSeries(user), testBadges(user)]);
  const { thumbs, designImages } = await episodeThumbs(user, all.flatMap((s) => s.episodes.map((e) => e.id)));
  const missingCount = all.reduce((n, s) => n + s.episodes.filter((e) => missingParts(e).length).length, 0);
  // With "Missing content" on: only episodes that still lack something (and, on the board, only their series).
  const series = missing
    ? all.map((s) => ({ ...s, episodes: s.episodes.filter((e) => missingParts(e).length) })).filter((s) => view === "month" || s.episodes.length)
    : all;
  const keep = (q: string) => `/calendar?${q}${missing ? "&missing=1" : ""}`;
  const viewQuery = (v: View) => (v === "month" ? "" : `view=${v}&`);

  const tab = (v: View, label: string) => (
    <Link
      href={keep(`${viewQuery(v)}month=${month}`)}
      aria-current={view === v ? "page" : undefined}
      className={cn("rounded-full px-3 py-1.5 text-caption font-medium", view === v ? "bg-white/10 text-ink" : "text-ink-muted hover:text-ink")}
    >
      {label}
    </Link>
  );

  return (
    <TestBadgesProvider value={badges}>
    <div className="space-y-5">
      <PageHeader
        icon="calendar"
        eyebrow="Calendar"
        title="Calendar"
        description="Plan your series: each episode with its status and the day it goes out. Drag an episode to another day to move it."
        actions={<SeriesButton />}
      />
      {series.length === 0 ? (
        <EmptyState icon="calendar" title="No series yet." action={<SeriesButton />}>
          Start a series, then add its episodes.
        </EmptyState>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <nav className="flex gap-1 rounded-full bg-white/[0.04] p-1">
              {tab("month", "Month")}
              {tab("series", "Series")}
              {tab("grid", "Grid")}
            </nav>
            <Link
              href={`/calendar?${viewQuery(view)}month=${month}${missing ? "" : "&missing=1"}`}
              aria-pressed={missing}
              title="Episodes not yet published that still lack a video, a thumbnail or captions"
              className={cn(
                "rounded-full border px-3 py-1 text-caption font-medium",
                missing ? "border-warning/50 bg-warning/15 text-warning" : "border-line text-ink-muted hover:text-ink",
              )}
            >
              Missing content · {missingCount}
            </Link>
            {view === "month" && (
              <div className="flex items-center gap-2">
                <Link href={keep(`month=${shiftMonth(month, -1)}`)} aria-label="Previous month" className="rounded-full px-2 py-1 text-ink-muted hover:bg-white/[0.06] hover:text-ink">
                  ‹
                </Link>
                <h2 className="min-w-36 text-center text-body font-semibold">{monthLabel(month)}</h2>
                <Link href={keep(`month=${shiftMonth(month, 1)}`)} aria-label="Next month" className="rounded-full px-2 py-1 text-ink-muted hover:bg-white/[0.06] hover:text-ink">
                  ›
                </Link>
                <Link href={keep("")} className="rounded-full px-3 py-1 text-caption text-ink-muted hover:bg-white/[0.06] hover:text-ink">
                  Today
                </Link>
              </div>
            )}
          </div>
          {view === "month" ? (
            <MonthView month={month} series={series} thumbs={thumbs} designImages={designImages} />
          ) : series.length === 0 && missing ? (
            <EmptyState icon="check" title="Nothing missing.">
              Every episode not yet published has its video, thumbnail and captions.
            </EmptyState>
          ) : view === "grid" ? (
            <GridView series={series} thumbs={thumbs} designImages={designImages} />
          ) : (
            <SeriesBoard series={series} thumbs={thumbs} designImages={designImages} missingOnly={missing} />
          )}
        </>
      )}
    </div>
    </TestBadgesProvider>
  );
}
