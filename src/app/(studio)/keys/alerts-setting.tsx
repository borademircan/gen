"use client";

import { Badge, Button } from "@/components/ui";
import { requestAlerts, useAlertPermission } from "../job-alerts";

/** Settings row for desktop alerts when a job finishes. */
export function AlertsSetting() {
  const permission = useAlertPermission();
  const note =
    permission === "denied"
      ? "Blocked by the browser. Allow notifications for this site in the browser's site settings, then reload."
      : permission === "unsupported"
        ? "This browser doesn't support desktop notifications."
        : "A desktop notification when a job finishes while Gen is in the background.";
  return (
    <div className="flex items-center justify-between gap-4 p-(--space-card)">
      <div className="min-w-0">
        <h2 className="text-body font-medium text-ink">Desktop alerts</h2>
        <p className="text-caption text-ink-muted">{note}</p>
      </div>
      {permission === "default" ? (
        <Button size="sm" variant="primary" onClick={() => void requestAlerts()}>
          Turn on
        </Button>
      ) : (
        <Badge tone={permission === "granted" ? "success" : permission === "denied" ? "warning" : "neutral"} dot>
          {permission === "granted" ? "On" : permission === "denied" ? "Blocked" : "Off"}
        </Badge>
      )}
    </div>
  );
}
