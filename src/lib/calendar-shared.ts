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

/** Where an episode is posted, and the text each place takes (limits are the platforms' own). */
export const CAPTION_PLATFORMS = [
  {
    key: "youtube",
    label: "YouTube",
    fields: [
      { key: "title", label: "Title", max: 100, long: false, hint: "Up to 100 characters" },
      { key: "description", label: "Description", max: 5000, long: true, hint: "Up to 5,000 characters" },
      { key: "tags", label: "Tags", max: 500, long: false, hint: "Comma-separated, up to 500 characters in all" },
    ],
  },
  {
    key: "linkedin",
    label: "LinkedIn",
    fields: [{ key: "text", label: "Post", max: 3000, long: true, hint: "Up to 3,000 characters" }],
  },
] as const;

export type CaptionPlatform = (typeof CAPTION_PLATFORMS)[number]["key"];
export type Captions = Record<string, Record<string, string>>;

/** Whether any caption field has text. */
export const hasCaptions = (c: Captions) => Object.values(c).some((p) => Object.values(p).some((v) => v.trim()));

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
