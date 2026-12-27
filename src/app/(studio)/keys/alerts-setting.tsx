"use client";

import { useSyncExternalStore } from "react";
import { Switch } from "@/components/ui";
import { setAlerts, useAlertPermission, useAlertsOn } from "../job-alerts";
import { notificationBlocker, setSound, soundOn, SOUND_CHANGED } from "../notifications/browser-alerts";

const noSubscribe = () => () => {};

/** Settings row for browser notifications: one for each new notification while you're away from Gen. */
export function AlertsSetting() {
  const permission = useAlertPermission();
  const on = useAlertsOn();
  // Worked out in the browser only (it reads the device and how Gen was opened); nothing on the server.
  const blocker = useSyncExternalStore(noSubscribe, notificationBlocker, () => null);
  const note = blocker
    ? blocker
    : permission === "denied"
      ? "Blocked by the browser. Allow notifications for this site in the browser's site settings, then reload."
      : "A notification from your browser for each new notification (finished jobs, posts, replies, pages) while you're in another tab, window or app.";
  return (
    <div className="flex items-center justify-between gap-4 p-(--space-card)">
      <div className="min-w-0">
        <h2 className="text-body font-medium text-ink">Browser notifications</h2>
        <p className={`text-caption ${permission === "denied" || blocker ? "text-warning" : "text-ink-muted"}`}>{note}</p>
        {on && (
          <p className="mt-1 text-caption text-ink-muted">
            Turning this on shows one right away. If you didn&apos;t see it, allow notifications for your browser in your computer&apos;s or phone&apos;s settings (and check Focus / Do Not Disturb).
          </p>
        )}
      </div>
      <Switch on={on} onChange={(v) => void setAlerts(v)} label="Browser notifications" hideLabel disabled={permission === "denied" || permission === "unsupported" || Boolean(blocker)} />
    </div>
  );
}

const subscribeSound = (on: () => void) => {
  window.addEventListener(SOUND_CHANGED, on);
  return () => window.removeEventListener(SOUND_CHANGED, on);
};

/** Settings row for the notification sound (kept in this browser). */
export function SoundSetting() {
  const on = useSyncExternalStore(subscribeSound, soundOn, () => true);
  return (
    <div className="flex items-center justify-between gap-4 p-(--space-card)">
      <div className="min-w-0">
        <h2 className="text-body font-medium text-ink">Notification sound</h2>
        <p className="text-caption text-ink-muted">A soft chime in this browser when a new notification comes in. Turning it on plays it once.</p>
      </div>
      <Switch on={on} onChange={setSound} label="Notification sound" hideLabel />
    </div>
  );
}
