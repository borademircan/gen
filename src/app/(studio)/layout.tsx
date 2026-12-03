import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { spendSummary } from "@/lib/budget";
import { formatUsd } from "@/lib/pricing";
import { AssistantPanel } from "./assistant-panel";
import { NavLinks } from "./nav-links";

export default async function StudioLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser();
  const spend = await spendSummary();

  return (
    <div className="flex flex-1 flex-col md:flex-row">
      {/* Sidebar on wide screens; a scrollable top bar on narrow ones. */}
      <aside className="flex shrink-0 items-center gap-4 overflow-x-auto border-b border-white/10 bg-black/40 px-4 py-3 md:sticky md:top-0 md:h-screen md:w-60 md:flex-col md:items-stretch md:gap-6 md:overflow-y-auto md:border-r md:border-b-0 md:px-3 md:py-5">
        <Link href="/" className="px-3 text-lg font-semibold tracking-tight">
          Gen
        </Link>

        <NavLinks />

        <div className="hidden space-y-4 px-3 md:mt-auto md:block">
          <Link href="/spend" className="block space-y-3 rounded-lg hover:opacity-90" aria-label="Spending">
            <p className="flex justify-between gap-2 text-xs text-white/60">
              <span>Today</span>
              <span className="tabular-nums">{formatUsd(spend.todayMicros)}</span>
            </p>
            <p className="flex justify-between gap-2 text-xs text-white/60">
              <span>This month</span>
              <span className="tabular-nums">{formatUsd(spend.monthMicros)}</span>
            </p>
            {spend.runningMicros > 0 && (
              <p className="text-[11px] text-white/40">+{formatUsd(spend.runningMicros)} running</p>
            )}
          </Link>
          <div className="space-y-2 border-t border-white/10 pt-4 text-sm">
            <p className="truncate text-white/70" title={user.email}>
              {user.email}
            </p>
            <form action="/auth/logout" method="post">
              <button className="w-full rounded-md border border-white/15 px-2 py-1 text-white/70 hover:bg-white/10">Sign out</button>
            </form>
          </div>
        </div>

        <form action="/auth/logout" method="post" className="ml-auto md:hidden">
          <button className="whitespace-nowrap rounded-md border border-white/15 px-2 py-1 text-sm text-white/70">Sign out</button>
        </form>
      </aside>

      <main className="min-w-0 flex-1 p-6">
        <div className="mx-auto max-w-6xl">{children}</div>
      </main>
      <AssistantPanel />
    </div>
  );
}
