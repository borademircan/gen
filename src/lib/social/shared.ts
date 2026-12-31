// Posting to Instagram, Facebook, LinkedIn, YouTube and TikTok: the platforms, statuses and file rules. Plain functions, safe in
// the browser, on the server and in the worker.

/** What an account can be connected on. */
export const ACCOUNT_PLATFORMS = ["instagram", "facebook", "linkedin", "youtube", "tiktok"] as const;
export type AccountPlatform = (typeof ACCOUNT_PLATFORMS)[number];
export const isAccountPlatform = (v: unknown): v is AccountPlatform => ACCOUNT_PLATFORMS.includes(v as AccountPlatform);

/** Where an episode can be posted: a Short has its own text, but goes to the same YouTube channel. */
export const SOCIAL_PLATFORMS = [...ACCOUNT_PLATFORMS, "youtube_shorts"] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];
export const isPostPlatform = (v: unknown): v is SocialPlatform => SOCIAL_PLATFORMS.includes(v as SocialPlatform);
export const accountPlatform = (p: SocialPlatform): AccountPlatform => (p === "youtube_shorts" ? "youtube" : p);

export const SOCIAL: Record<SocialPlatform, { label: string; account: string; textField: string }> = {
  instagram: { label: "Instagram", account: "Instagram account", textField: "caption" },
  facebook: { label: "Facebook", account: "Facebook Page", textField: "text" },
  linkedin: { label: "LinkedIn", account: "LinkedIn profile", textField: "text" },
  youtube: { label: "YouTube", account: "YouTube channel", textField: "title" },
  youtube_shorts: { label: "YouTube Shorts", account: "YouTube channel", textField: "title" },
  tiktok: { label: "TikTok", account: "TikTok account", textField: "caption" },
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
  /** YouTube and TikTok: marked as altered or AI-made content that looks real. */
  altered: boolean;
  /** How it's doing, once Analytics has numbers for it. */
  stats: PostMetrics | null;
};
export type AccountView = { id: string; platform: AccountPlatform; name: string; needsReconnect: boolean; /** When a sign-in that can't renew itself stops working. */ endsAt: string | null };
/** The file a post would use now, or why there is none. */
export type MediaView = { url: string; type: "image" | "video" } | null;

export type MediaFile = { type: "image" | "video"; contentType: string; width: number | null; height: number | null; durationS: number | null; bytes: number | null };

const MB = 1024 * 1024;

/** Why this platform won't take this file, or null. Limits: each platform's docs, December 2026. */
export function mediaProblem(platform: SocialPlatform, f: MediaFile): string | null {
  const { label } = SOCIAL[platform];
  if (accountPlatform(platform) === "youtube") {
    if (f.type !== "video") return "YouTube takes videos, and this episode has an image";
    // Gen's own limit: the file is held in memory while it's sent.
    if (f.bytes !== null && f.bytes > 1024 * MB) return "Gen sends videos up to 1 GB to YouTube; upload this one in YouTube Studio";
    if (platform === "youtube_shorts") {
      if (f.durationS !== null && f.durationS > 180) return "A Short is up to 3 minutes; post this one as a YouTube video";
      if (f.width && f.height && f.width > f.height) return "A Short is tall or square; this video is wide";
    }
    return null;
  }
  if (platform === "tiktok") {
    if (f.type !== "video") return "Gen posts videos to TikTok, and this episode has an image";
    if (!["video/mp4", "video/quicktime", "video/webm"].includes(f.contentType)) return "TikTok takes MP4, MOV and WebM videos";
    if (f.durationS !== null && f.durationS < 3) return "TikTok takes videos of 3 seconds or more";
    if (f.durationS !== null && f.durationS > 600) return "TikTok takes videos up to 10 minutes from other apps";
    if (f.bytes !== null && f.bytes > 1024 * MB) return "TikTok takes videos up to 1 GB";
    if (f.width && f.height && Math.min(f.width, f.height) < 360) return "TikTok takes videos of at least 360 pixels on each side";
    return null;
  }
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

/** Why this platform won't take the text, or null: rules the caption fields don't already keep. */
export function textProblem(platform: SocialPlatform, fields: Record<string, string>): string | null {
  if (platform === "tiktok" && (fields.caption ?? "").trim().length > 2200) return "TikTok takes captions up to 2,200 characters from other apps";
  if (accountPlatform(platform) !== "youtube") return null;
  if (/[<>]/.test(`${fields.title ?? ""}${fields.description ?? ""}`)) return "YouTube doesn't take < or > in the title or description";
  return null;
}

/** One day's numbers for an account. "views" is what LinkedIn calls impressions. */
export type DayMetrics = {
  views?: number;
  interactions?: number;
  profileViews?: number;
  /** Views YouTube hasn't put on a day yet, as of that day's fetch: only the latest one counts. */
  lateViews?: number;
  /** Minutes watched (YouTube). */
  watchMin?: number;
  /** Taps on the website link in the profile (Instagram). */
  linkTaps?: number;
  newFollowers?: number;
  /** Followers who left that day. */
  lostFollowers?: number;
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
