// Posting to Instagram, Facebook and LinkedIn: the platforms, statuses and file rules. Plain functions, safe in
// the browser, on the server and in the worker.

export const SOCIAL_PLATFORMS = ["instagram", "facebook", "linkedin"] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];
export const isSocialPlatform = (v: unknown): v is SocialPlatform => SOCIAL_PLATFORMS.includes(v as SocialPlatform);

export const SOCIAL: Record<SocialPlatform, { label: string; account: string; textField: string }> = {
  instagram: { label: "Instagram", account: "Instagram account", textField: "caption" },
  facebook: { label: "Facebook", account: "Facebook Page", textField: "text" },
  linkedin: { label: "LinkedIn", account: "LinkedIn profile", textField: "text" },
};

/** "check": the platform never answered the last call, so only the person can say if it went out. */
export const POST_STATUSES = {
  scheduled: { label: "Scheduled", tone: "accent" },
  preparing: { label: "Uploading", tone: "info" },
  publishing: { label: "Publishing", tone: "info" },
  confirming: { label: "Processing", tone: "info" },
  published: { label: "Published", tone: "success" },
  failed: { label: "Didn't go out", tone: "danger" },
  check: { label: "Please check", tone: "warning" },
} as const;
export type PostStatus = keyof typeof POST_STATUSES;

/** On its way or waiting for its time: its platform can't be taken off the episode. */
export const ACTIVE: PostStatus[] = ["scheduled", "preparing", "publishing", "confirming"];
/** Nothing has been sent for good yet, so it can still be cancelled. */
export const CANCELLABLE: PostStatus[] = ["scheduled", "preparing"];

export type PostView = {
  platform: SocialPlatform;
  accountId: string | null;
  accountName: string | null;
  scheduledAt: string;
  status: PostStatus;
  url: string | null;
  error: string | null;
  commentError: string | null;
  /** How it's doing, once Analytics has numbers for it. */
  stats: PostMetrics | null;
};
export type AccountView = { id: string; platform: SocialPlatform; name: string; needsReconnect: boolean; /** When a sign-in that can't renew itself stops working. */ endsAt: string | null };
/** The file a post would use now, or why there is none. */
export type MediaView = { url: string; type: "image" | "video" } | null;

export type MediaFile = { type: "image" | "video"; contentType: string; width: number | null; height: number | null; durationS: number | null; bytes: number | null };

const MB = 1024 * 1024;

/** Why this platform won't take this file, or null. Limits: Meta's and LinkedIn's docs, December 2026. */
export function mediaProblem(platform: SocialPlatform, f: MediaFile): string | null {
  const { label } = SOCIAL[platform];
  if (f.type === "video") {
    if (f.contentType !== "video/mp4") return `${label} takes MP4 videos; this one is ${f.contentType.replace("video/", "").toUpperCase()}`;
    if (platform === "instagram") {
      if (f.durationS !== null && f.durationS < 3) return "Instagram takes videos of 3 seconds or more";
      if (f.durationS !== null && f.durationS > 15 * 60) return "Instagram takes videos up to 15 minutes";
      if (f.bytes !== null && f.bytes > 300 * MB) return "Instagram takes videos up to 300 MB";
    }
    if (platform === "linkedin") {
      if (f.durationS !== null && f.durationS < 3) return "LinkedIn takes videos of 3 seconds or more";
      if (f.durationS !== null && f.durationS > 30 * 60) return "LinkedIn takes videos up to 30 minutes";
      if (f.bytes !== null && f.bytes > 500 * MB) return "LinkedIn takes videos up to 500 MB";
    }
    return null;
  }
  if (platform === "instagram" && f.width && f.height) {
    const ratio = f.width / f.height;
    // A little slack for sizes rounded to whole pixels.
    if (ratio < 0.795 || ratio > 1.915) return "Instagram takes images between 4:5 (tall) and 1.91:1 (wide); this one is outside that";
  }
  return null;
}

/** One day's numbers for an account. "views" is what LinkedIn calls impressions. */
export type DayMetrics = {
  views?: number;
  interactions?: number;
  profileViews?: number;
  linkTaps?: number;
  newFollowers?: number;
  /** All followers at the end of that day. */
  followers?: number;
  /** Different people reached in the `reachedDays` days up to this one: days can't be added up for this. */
  reached?: number;
  reachedDays?: number;
};
/** A post's numbers since it went out. */
export type PostMetrics = { views?: number; reached?: number; interactions?: number; likes?: number; comments?: number; shares?: number; saves?: number; avgWatchS?: number };

/** How late a post may still go out when the worker was down at its time. */
export const LATE_MS = 2 * 60 * 60_000;

/** The value a datetime-local input takes, in this browser's own time zone. */
export function localInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** The time offered first: 18:00 on the episode's day if that is still ahead, else an hour from now. */
export function suggestedTime(publishOn: string | null, now = new Date()): Date {
  if (publishOn) {
    const d = new Date(`${publishOn}T18:00`);
    if (d.getTime() > now.getTime() + 5 * 60_000) return d;
  }
  const d = new Date(now.getTime() + 60 * 60_000);
  d.setSeconds(0, 0);
  return d;
}
