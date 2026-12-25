import type { JobActivity } from "@/lib/generations";

const PENDING = new Set<JobActivity["status"]>(["queued", "running", "finalizing"]);

/** The jobs a tab knows about: the ones still going, and the ones already finished. */
export type SeenJobs = { running: Set<string>; done: Set<string> };

/**
 * What changed since the last check. A job counts as finished the first time it's seen finished, even
 * if it started and ended between two checks. Nothing is announced on a tab's first check: those
 * finished before it opened. `moved` is true when a job started or finished.
 */
export function jobChanges(jobs: JobActivity[], seen: SeenJobs | null) {
  const next: SeenJobs = { running: new Set(), done: new Set(seen?.done) };
  const finished: JobActivity[] = [];
  let moved = false;
  for (const j of jobs) {
    if (PENDING.has(j.status)) {
      next.running.add(j.id);
      // Started since the last check (from anywhere: a chat, another tab, a board).
      if (seen && !seen.running.has(j.id)) moved = true;
    } else {
      if (seen && !seen.done.has(j.id)) finished.push(j);
      next.done.add(j.id);
    }
  }
  return { finished, moved: moved || finished.length > 0, next };
}
