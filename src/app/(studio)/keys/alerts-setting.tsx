"use client";

import { Switch } from "@/components/ui";
import { setAlerts, useAlertPermission, useAlertsOn } from "../job-alerts";

/** Settings row for desktop alerts when a job finishes. */
export function AlertsSetting() {
  const permission = useAlertPermission();
  const on = useAlertsOn();
  const note =
    permission === "denied"
      ? "Blocked by the browser. Allow notifications for this site in the browser's site settings, then reload."
      : permission === "unsupported"
        ? "This browser doesn't support desktop notifications."
        : "A desktop notification in this browser when a job finishes while you're in another tab, window or app.";
  return (
    <div className="flex items-center justify-between gap-4 p-(--space-card)">
      <div className="min-w-0">
        <h2 className="text-body font-medium text-ink">Desktop alerts</h2>
        <p className={`text-caption ${permission === "denied" ? "text-warning" : "text-ink-muted"}`}>{note}</p>
        {on && <p className="mt-1 text-caption text-ink-muted">Turning this on shows one right away. If you didn&apos;t see it, allow notifications for your browser in your computer&apos;s settings.</p>}
      </div>
      <Switch on={on} onChange={(v) => void setAlerts(v)} label="Desktop alerts" hideLabel disabled={permission === "denied" || permission === "unsupported"} />
    </div>
  );
}
