// Posting to Instagram, Facebook, LinkedIn and YouTube: the platforms, statuses and file rules. Plain functions, safe in
// the browser, on the server and in the worker.

/** What an account can be connected on. */
export const ACCOUNT_PLATFORMS = ["instagram", "facebook", "linkedin", "youtube"] as const;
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
};

/**
 * How a post marked as made with AI is labelled, by platform and file (each posting API, checked December 2026):
 * - "native": the platform shows its own label. YouTube: status.containsSyntheticMedia. Instagram: is_ai_generated on
 *   the container ("AI info"). Facebook photo and album posts: is_ai_generated set on the post right after it's out.
 * - "caption": the API has no field (LinkedIn's Posts API; Facebook's /videos, whose label only comes with its Reels
 *   API), so AI_LINE is added at the end of the text.
 * Images also carry IPTC's "made by a trained algorithm" mark in their file (media.ts), which Meta says it reads.
 */
export function aiLabel(platform: SocialPlatform, type: "image" | "video"): "native" | "caption" {
  if (platform === "linkedin") return "caption";
  if (platform === "facebook") return type === "image" ? "native" : "caption";
  return "native";
}
export const AI_LINE = "Made with AI";
/** The most text each platform's API takes in one post, where Gen's own field could reach it. */
const TEXT_MAX: Partial<Record<SocialPlatform, number>> = { instagram: 2200, linkedin: 3000 };

/** The text a post goes out with: AI_LINE at the end, on its own line, when labelled and the API has no field for it. */
export function postText(platform: SocialPlatform, text: string, altered: boolean, type: "image" | "video"): string {
  const t = text.trim();
  if (!altered || aiLabel(platform, type) !== "caption" || !t || t.toLowerCase().includes(AI_LINE.toLowerCase())) return t;
  return `${t}\n\n${AI_LINE}`;
}

/** Why the text can't go out with the AI line added, or null. */
export function aiLineProblem(platform: SocialPlatform, text: string, altered: boolean, type: "image" | "video"): string | null {
  const max = TEXT_MAX[platform];
  if (!max || postText(platform, text, altered, type).length <= max) return null;
  return `With “${AI_LINE}” added, the ${SOCIAL[platform].label} ${SOCIAL[platform].textField} is over ${max.toLocaleString("en")} characters. Shorten it, or untick the AI label.`;
}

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
  /** "" for the episode's post; "A" or "B" for a version of an Instagram trial (A/B tests). */
  variant: "" | "A" | "B";
  /** An Instagram trial reel (shown to non-followers first). */
  trial: boolean;
  accountId: string | null;
  accountName: string | null;
  scheduledAt: string;
  status: PostStatus;
  url: string | null;
  error: string | null;
  commentError: string | null;
  /** Labelled as made with AI: how depends on the platform (aiLabel). */
  altered: boolean;
  /** YouTube: the playlist it's added to once it's public. */
  playlistId: string | null;
  /** Instagram: also shared to the story (null when not asked). */
  story: { state: "pending" | "done" | "failed"; error?: string } | null;
  /** How it's doing, once Analytics has numbers for it. */
  stats: PostMetrics | null;
};
export type AccountView = { id: string; platform: AccountPlatform; name: string; needsReconnect: boolean; /** When a sign-in that can't renew itself stops working. */ endsAt: string | null };
/** The file a post would use now, or why there is none. */
/** `count`: how many files go out (more than one is a carousel; `url` is the first). */
export type MediaView = { url: string; type: "image" | "video"; count: number } | null;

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

/** Why this platform won't take the text, or null. Only YouTube has rules the caption fields don't already keep. */
export function textProblem(platform: SocialPlatform, fields: Record<string, string>): string | null {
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
/** `skipRate`: Reels, the percentage of views skipped in the first 3 seconds; `reposts`: Instagram reposts. */
export type PostMetrics = { views?: number; reached?: number; interactions?: number; likes?: number; comments?: number; shares?: number; saves?: number; avgWatchS?: number; skipRate?: number; reposts?: number };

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
