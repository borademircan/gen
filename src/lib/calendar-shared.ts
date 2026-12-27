// The calendar's statuses, series colours and month maths: plain functions, safe in the browser
// and on the server (lib/calendar.ts keeps the data).

export const EPISODE_STATUSES = [
  { value: "idea", label: "Idea", tone: "neutral" },
  { value: "script", label: "Script", tone: "info" },
  { value: "production", label: "In production", tone: "warning" },
  { value: "ready", label: "Ready", tone: "accent" },
  { value: "scheduled", label: "Scheduled", tone: "accent" },
  { value: "published", label: "Published", tone: "success" },
] as const;

export type EpisodeStatus = (typeof EPISODE_STATUSES)[number]["value"];

export const statusOf = (value: string) => EPISODE_STATUSES.find((s) => s.value === value) ?? EPISODE_STATUSES[0];

/** Colours a series can have; each new series takes the next one. */
export const SERIES_COLORS = ["#7c6cf6", "#2fb4a6", "#e0884a", "#d4567a", "#4a90e2", "#c9a227", "#8bbf4c", "#a06cd5"] as const;

/** "2026-12-22": a calendar day with no time zone. */
export const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
/** "2026-12": a month. */
export const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

const pad = (n: number) => String(n).padStart(2, "0");
const dayOf = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** Today where the code runs (the browser's own date when called there). */
export function today(now = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The month a day falls in. */
export const monthOf = (day: string) => day.slice(0, 7);

/** The month `by` months after (or before) `month`. */
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

/** "December 2026". */
export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** "Tue 22 Dec". */
export function dayLabel(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

/**
 * The weeks a month view shows, Monday first: whole weeks from the one holding the 1st to the one
 * holding the last day, each day marked as in the month or not.
 */
export function monthGrid(month: string): { day: string; inMonth: boolean }[][] {
  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const d = new Date(first);
  d.setUTCDate(1 - ((first.getUTCDay() + 6) % 7));
  const last = new Date(Date.UTC(y, m, 0));
  const weeks: { day: string; inMonth: boolean }[][] = [];
  while (d <= last || weeks.at(-1)!.length < 7) {
    if (!weeks.length || weeks.at(-1)!.length === 7) weeks.push([]);
    weeks.at(-1)!.push({ day: dayOf(d), inMonth: d.getUTCMonth() === m - 1 });
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return weeks;
}

/** One piece of text a platform takes with the video. */
export type CaptionField = {
  key: string;
  label: string;
  max: number;
  long: boolean;
  hint: string;
  /** "tags": a comma-separated list without # (as YouTube's Tags box takes it); "url": a link. */
  kind?: "tags" | "url";
  /** Most #hashtags the text may hold (they're written in it, ready to paste). */
  maxHashtags?: number;
};

export type CaptionPlatformSpec = {
  key: string;
  label: string;
  /** The first field is the one an episode needs before its captions count as done. */
  fields: CaptionField[];
  /** How Claude writes for this platform. */
  guide: string;
};

/** The comment you post yourself under the video right after it goes out. Never required. */
const firstComment = (max: number, extra: Partial<CaptionField> = {}): CaptionField => ({
  key: "firstComment",
  label: "First comment",
  max,
  long: true,
  hint: `Post it yourself right after publishing; up to ${max.toLocaleString("en")} characters`,
  ...extra,
});

/**
 * Where an episode can be posted, and the text each place takes. Limits are each platform's own as
 * of December 2026; where published figures disagree, the lower one is used (noted in the hint).
 */
export const CAPTION_PLATFORMS: CaptionPlatformSpec[] = [
  {
    key: "instagram",
    label: "Instagram",
    fields: [
      { key: "caption", label: "Caption", max: 2200, long: true, maxHashtags: 5, hint: "Up to 2,200 characters, hashtags included (at most 5, Instagram's current cap); about the first 125 show before “more”" },
      firstComment(2200, { hint: "Goes up by itself when Gen publishes the post; up to 2,200 characters", maxHashtags: 5 }),
    ],
    guide: "Caption, ready to paste as one: a hook in the first 125 characters, then 2–4 short lines on the point, a call to save or share, line breaks between ideas, a few emojis at most, and on the last line 3–5 specific hashtags with # (never more than 5). First comment: one or two lines that start a conversation (a question or an extra tip), no hashtags.",
  },
  {
    key: "facebook",
    label: "Facebook",
    fields: [
      { key: "text", label: "Post", max: 5000, long: true, hint: "Up to 5,000 here (Facebook allows far more, but short posts read better)" },
      firstComment(8000, { hint: "Goes up by itself when Gen publishes the post; up to 8,000 characters" }),
    ],
    guide: "Post: conversational, 2–4 short paragraphs, a question at the end to start comments, at most 2 hashtags. First comment: one or two lines with an extra tip or question, and the published link if there is one.",
  },
  {
    key: "threads",
    label: "Threads",
    fields: [
      { key: "text", label: "Post", max: 500, long: true, hint: "Up to 500 characters" },
      { key: "topic", label: "Topic", max: 50, long: false, hint: "One topic tag, without #" },
    ],
    guide: "Post: one sharp, opinionated take in 1–3 sentences, plain words, no hashtags in the text. Topic: one short topic tag, no #.",
  },
  {
    key: "pinterest",
    label: "Pinterest",
    fields: [
      { key: "title", label: "Pin title", max: 100, long: false, hint: "Up to 100 characters" },
      { key: "description", label: "Description", max: 800, long: true, hint: "Up to 800 characters; shown when the Pin is opened" },
      { key: "link", label: "Destination link", max: 2000, long: false, kind: "url", hint: "Where the Pin leads, e.g. the video" },
      { key: "altText", label: "Alt text", max: 500, long: false, hint: "What the image shows, for screen readers" },
    ],
    guide: "Title: keyword-first and descriptive, like a search phrase. Description: 2–3 sentences with the words people would search for, no hashtags. Alt text: what the thumbnail shows. Leave link empty unless the episode has a published link.",
  },
  {
    key: "tiktok",
    label: "TikTok",
    fields: [
      { key: "caption", label: "Caption", max: 4000, long: true, hint: "Up to 4,000 characters in the app (2,200 through scheduling tools)" },
      firstComment(150),
    ],
    guide: "Caption: short and punchy, one line that adds to the video (not a summary), then 3–5 hashtags mixing broad and niche, with #. First comment: one short question or line under 150 characters, no hashtags.",
  },
  {
    key: "linkedin",
    label: "LinkedIn",
    fields: [
      { key: "text", label: "Post", max: 3000, long: true, hint: "Up to 3,000 characters; about the first 210 show before “more”" },
      firstComment(1250, { hint: "Goes up by itself when Gen publishes the post; up to 1,250 characters" }),
    ],
    guide: "Post: a hook in the first line, then 3 to 6 short lines or bullets on the key point, a question to invite comments, and 3 to 5 hashtags at the end. Plain, confident, no hype. First comment: one or two lines that add something the post leaves out, and the published link if there is one.",
  },
  {
    key: "youtube",
    label: "YouTube",
    fields: [
      { key: "title", label: "Title", max: 100, long: false, hint: "Up to 100 characters" },
      { key: "description", label: "Description", max: 5000, long: true, hint: "Up to 5,000 characters" },
      { key: "tags", label: "Tags", max: 500, long: false, kind: "tags", hint: "For YouTube Studio's Tags box: comma-separated, no #, up to 500 characters in all" },
      firstComment(10_000, { hint: "Goes up by itself when Gen publishes the video; pin it yourself. Up to 10,000 characters" }),
    ],
    guide: "Title, description and tags each go into their own box in YouTube Studio. Title: specific and curiosity-led, no clickbait, no emojis, no hashtags. Description: two or three short paragraphs on what the viewer learns, a one-line call to follow the series, then a last line of 2–3 hashtags with # (the first three show above the title). Tags: 8 to 15 search phrases, comma-separated, without #. First comment, to pin: one or two lines asking viewers a specific question about the topic.",
  },
  {
    key: "youtube_shorts",
    label: "YouTube Shorts",
    fields: [
      { key: "title", label: "Title", max: 100, long: false, hint: "Up to 100 characters; shorter reads better on the Shorts feed" },
      { key: "description", label: "Description", max: 5000, long: true, hint: "Up to 5,000 characters; few people open it on a Short" },
      { key: "tags", label: "Tags", max: 500, long: false, kind: "tags", hint: "For YouTube Studio's Tags box: comma-separated, no #, up to 500 characters in all" },
      firstComment(10_000, { hint: "Goes up by itself when Gen publishes the video; pin it yourself. Up to 10,000 characters" }),
      { key: "relatedVideo", label: "Related video", max: 2000, long: false, kind: "url", hint: "Your long video this Short points viewers to (a Shorts-only link)" },
    ],
    guide: "Title, description and tags each go into their own box in YouTube Studio. Title: under 60 characters, a hook or question that makes people stop scrolling, no clickbait, no hashtags. Description: one or two lines, then a last line of 2–3 hashtags with #, including #Shorts. Tags: 5 to 10 search phrases, comma-separated, without #. First comment, to pin: one short question about the topic. Related video: the episode's published long video if there is one, else empty.",
  },
  {
    key: "snapchat",
    label: "Snapchat",
    fields: [{ key: "caption", label: "Spotlight caption", max: 160, long: false, hint: "Up to 160 characters, hashtags included" }],
    guide: "Spotlight caption: one casual line under 120 characters plus 1–3 hashtags, with #.",
  },
];

export const PLATFORM_KEYS = CAPTION_PLATFORMS.map((p) => p.key);
/**
 * Channels for one version of an Instagram trial (A/B tests): an item linked "for" one of these is that
 * version's video. Normal Instagram posts never use them; version A falls back to the episode's own video.
 */
export const VERSION_CHANNELS = ["instagram:A", "instagram:B"] as const;
export type VersionChannel = (typeof VERSION_CHANNELS)[number];
export const versionChannel = (platform: string, variant: "A" | "B") => `${platform}:${variant}`;
export const channelLabel = (key: string) => {
  const v = /^([a-z_]+):([AB])$/.exec(key);
  return v ? `${CAPTION_PLATFORMS.find((p) => p.key === v[1])?.label ?? v[1]} · version ${v[2]}` : (CAPTION_PLATFORMS.find((p) => p.key === key)?.label ?? key);
};
/** Where an episode goes when nothing else says so. */
export const DEFAULT_PLATFORMS = ["youtube", "linkedin"];

export const platformOf = (key: string) => CAPTION_PLATFORMS.find((p) => p.key === key);

export type Captions = Record<string, Record<string, string>>;

/** The #hashtags written in a text (a number alone, like #1, isn't one). */
export const hashtagCount = (value: string) => (value.match(/(^|\s)#(?=[\p{N}_]*\p{L})[\p{L}\p{N}_]+/gu) ?? []).length;

/** The items of a comma-separated list (tags), without # and blanks. */
export const tagList = (value: string) =>
  value
    .split(",")
    .map((t) => t.trim().replace(/^#/, ""))
    .filter(Boolean);

/** What's wrong with a caption field's text, or null when it's fine. */
export function fieldProblem(platform: CaptionPlatformSpec, field: CaptionField, value: string): string | null {
  if (value.length > field.max) return `Keep the ${platform.label} ${field.label.toLowerCase()} under ${field.max.toLocaleString("en")} characters`;
  if (field.maxHashtags && hashtagCount(value) > field.maxHashtags) return `${platform.label} takes at most ${field.maxHashtags} hashtags`;
  if (field.kind === "tags" && value.includes("#")) return `${platform.label} ${field.label.toLowerCase()} go in without #: hashtags belong at the end of the description`;
  if (field.kind === "url" && value.trim() && !/^https?:\/\/\S+$/.test(value.trim())) return `The ${platform.label} ${field.label.toLowerCase()} must be a full link, starting with https://`;
  return null;
}

/** Whether every platform the episode goes to has its main text written. */
export function captionsDone(e: { platforms: string[]; captions: Captions }): boolean {
  return e.platforms.length > 0 && e.platforms.every((k) => Boolean(e.captions[k]?.[platformOf(k)?.fields[0].key ?? ""]?.trim()));
}

/** What a linked item is to its episode. */
export const ITEM_ROLES = ["video", "thumbnail", "voice", "other"] as const;
export type ItemRole = (typeof ITEM_ROLES)[number];
export type EpisodeItemKind = "generation" | "design" | "studio";

/** The role an item takes when linked: a design is the thumbnail, a Studio video the video, and so on. */
export function roleFor(kind: EpisodeItemKind, generationKind?: string): ItemRole {
  if (kind === "design") return "thumbnail";
  if (kind === "studio") return "video";
  if (generationKind === "video" || generationKind === "lipsync") return "video";
  if (generationKind === "image") return "thumbnail";
  if (generationKind === "tts") return "voice";
  return "other";
}

/** What an episode still lacks (video, thumbnail, captions); nothing once it's published. */
export function missingParts(e: { status: string; has: { video: boolean; thumbnail: boolean }; platforms: string[]; captions: Captions }): string[] {
  if (e.status === "published") return [];
  return [!e.has.video && "video", !e.has.thumbnail && "thumbnail", !captionsDone(e) && "captions"].filter((x): x is string => Boolean(x));
}
