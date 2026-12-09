import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { IconButton } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { spendSummary } from "@/lib/budget";
import { formatUsd } from "@/lib/pricing";
import { setupPending } from "@/lib/setup";
import { AssistantPanel } from "./assistant-panel";
import { JobAlerts } from "./job-alerts";
import { NavLinks } from "./nav-links";
import { StudioSidebar } from "./studio-sidebar";

export default async function StudioLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser();
  // An install whose setup wizard isn't finished goes back to it (installs from before it count as done).
  if (await setupPending()) redirect("/setup");
  const spend = await spendSummary();
  // Set by the menu's collapse button (studio-sidebar.tsx).
  const navCollapsed = (await cookies()).get("gen-nav")?.value === "collapsed";

  return (
    <div className="bg-aurora flex flex-1 flex-col md:flex-row">
      {/* Sidebar on wide screens; a scrollable top bar on narrow ones. */}
      <StudioSidebar initialCollapsed={navCollapsed}>
        <NavLinks />
        <JobAlerts />

        <div className="hidden space-y-3 md:mt-auto md:block md:group-data-[collapsed=true]:hidden">
          <Link href="/spend" aria-label="Spending" className="block space-y-2 rounded-card border border-line bg-surface-2/70 p-3.5 transition-colors hover:bg-surface-3/70">
            <p className="flex justify-between gap-2 text-caption text-ink-muted">
              <span>Today</span>
              <span className="font-mono tabular-nums text-ink">{formatUsd(spend.todayMicros)}</span>
            </p>
            <p className="flex justify-between gap-2 text-caption text-ink-muted">
              <span>This month</span>
              <span className="font-mono tabular-nums text-ink">{formatUsd(spend.monthMicros)}</span>
            </p>
            {spend.runningMicros > 0 && <p className="text-micro text-warning">+{formatUsd(spend.runningMicros)} running</p>}
          </Link>
          <div className="flex items-center gap-2 px-1">
            <span aria-hidden="true" className="bg-flare flex size-8 shrink-0 items-center justify-center rounded-full text-caption font-semibold text-canvas uppercase">
              {user.email.slice(0, 1)}
            </span>
            <p className="min-w-0 flex-1 truncate text-caption text-ink-soft" title={user.email}>
              {user.email}
            </p>
            <form action="/auth/logout" method="post">
              <IconButton type="submit" icon="logout" label="Sign out" variant="ghost" size="sm" tip="end" />
            </form>
          </div>
        </div>

        <form action="/auth/logout" method="post" className="ml-auto md:hidden">
          <IconButton type="submit" icon="logout" label="Sign out" variant="ghost" size="sm" tip="end" />
        </form>
      </StudioSidebar>

      <main className="min-w-0 flex-1 p-(--space-page) md:px-8 md:py-8">
        <div className="mx-auto max-w-6xl">{children}</div>
      </main>
      <AssistantPanel />
    </div>
  );
}
