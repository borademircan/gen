"use client";

import { Button, Panel, StatusDot } from "@/components/ui";
import { requestAlerts, useAlertPermission } from "../job-alerts";

/** Settings row for desktop alerts when a job finishes. */
export function AlertsSetting() {
  const permission = useAlertPermission();
  const on = permission === "granted";
  const note =
    permission === "granted"
      ? "On. You get a desktop notification when a job finishes while Gen is in the background."
      : permission === "denied"
        ? "Blocked by the browser. Allow notifications for this site in the browser's site settings, then reload."
        : permission === "unsupported"
          ? "This browser doesn't support desktop notifications."
          : "Off. Turn on to get a desktop notification when a job finishes while Gen is in the background.";
  return (
    <Panel title="Desktop alerts" bodyClassName="pt-2">
      <div className="flex items-center justify-between gap-4 text-body">
        <span className={`flex items-center gap-2.5 ${on ? "text-ink" : "text-ink-muted"}`}>
          <StatusDot tone={on ? "success" : "neutral"} glow={on} className={on ? "" : "opacity-50"} />
          {note}
        </span>
        {permission === "default" && (
          <Button size="sm" variant="primary" onClick={() => void requestAlerts()}>
            Turn on
          </Button>
        )}
      </div>
    </Panel>
  );
}
