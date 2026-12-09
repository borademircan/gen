import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { spendSummary } from "@/lib/budget";
import { listProjects } from "@/lib/folders";
import { formatUsd } from "@/lib/pricing";
import { setupPending } from "@/lib/setup";
import { AssistantPanel } from "./assistant-panel";
import { DeckSidebar } from "./deck/deck-sidebar";
import { JobAlerts } from "./job-alerts";
import { MainArea } from "./main-area";

export default async function StudioLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser();
  // An install whose setup wizard isn't finished goes back to it (installs from before it count as done).
  if (await setupPending()) redirect("/setup");
  const [spend, projects] = await Promise.all([spendSummary(), listProjects()]);
  // Set by the menu's collapse button (deck-sidebar.tsx).
  const navCollapsed = (await cookies()).get("gen-nav")?.value === "collapsed";

  return (
    <div className="bg-aurora flex flex-1">
      <Suspense>
        <DeckSidebar initialCollapsed={navCollapsed} projects={projects} spendToday={formatUsd(spend.todayMicros)} email={user.email} alerts={<JobAlerts />} />
      </Suspense>
      <MainArea>{children}</MainArea>
      <AssistantPanel />
    </div>
  );
}
