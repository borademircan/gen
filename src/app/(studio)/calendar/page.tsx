import Link from "next/link";
import { EmptyState, PageHeader, cn } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { listSeries } from "@/lib/calendar";
import { MONTH, monthLabel, shiftMonth, today } from "@/lib/calendar-shared";
import { MonthView, SeriesBoard, SeriesButton } from "./calendar-views";

// Calendar: your series and their episodes, on a month grid (by publish day) or as a board (by series).
export default async function CalendarPage({ searchParams }: PageProps<"/calendar">) {
  const user = await requireUser();
  const sp = await searchParams;
  const view = sp.view === "series" ? "series" : "month";
  const month = typeof sp.month === "string" && MONTH.test(sp.month) ? sp.month : today().slice(0, 7);
  const series = await listSeries(user);

  const tab = (v: "month" | "series", label: string) => (
    <Link
      href={v === "month" ? `/calendar?month=${month}` : `/calendar?view=series&month=${month}`}
      aria-current={view === v ? "page" : undefined}
      className={cn("rounded-full px-3 py-1.5 text-caption font-medium", view === v ? "bg-white/10 text-ink" : "text-ink-muted hover:text-ink")}
    >
      {label}
    </Link>
  );

  return (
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
            </nav>
            {view === "month" && (
              <div className="flex items-center gap-2">
                <Link href={`/calendar?month=${shiftMonth(month, -1)}`} aria-label="Previous month" className="rounded-full px-2 py-1 text-ink-muted hover:bg-white/[0.06] hover:text-ink">
                  ‹
                </Link>
                <h2 className="min-w-36 text-center text-body font-semibold">{monthLabel(month)}</h2>
                <Link href={`/calendar?month=${shiftMonth(month, 1)}`} aria-label="Next month" className="rounded-full px-2 py-1 text-ink-muted hover:bg-white/[0.06] hover:text-ink">
                  ›
                </Link>
                <Link href="/calendar" className="rounded-full px-3 py-1 text-caption text-ink-muted hover:bg-white/[0.06] hover:text-ink">
                  Today
                </Link>
              </div>
            )}
          </div>
          {view === "month" ? <MonthView month={month} series={series} /> : <SeriesBoard series={series} />}
        </>
      )}
    </div>
  );
}
