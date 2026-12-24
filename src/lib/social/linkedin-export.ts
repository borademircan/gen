import { strFromU8, unzipSync } from "fflate";
import { InputError } from "@/lib/generations";
import type { DayMetrics, PostMetrics } from "./shared";

// Reads the .xlsx LinkedIn makes with Export on its Content analytics page. LinkedIn gives analytics by
// API only to registered companies, so for a personal profile this file is the way in. Checked against a
// real export of December 2026: every cell is text, dates are month/day/year, headings are in English.

export type LinkedInExport = { days: { day: string; metrics: DayMetrics }[]; posts: { remoteId: string; url: string; title: string; kind: string; postedAt: Date; metrics: PostMetrics }[] };

const MAX_FILE = 5 * 1024 * 1024;
const MAX_PART = 20 * 1024 * 1024;
const notIt = () => new InputError("This isn't LinkedIn's analytics export. On LinkedIn, open Content analytics, press Export, and use that .xlsx file (with LinkedIn in English).");

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (s: string) => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e: string) => (e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITY[e] ?? m)));
const attr = (tag: string, name: string) => plain(new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? "");
const texts = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((m) => plain(m[1])).join("");

/** Each sheet's rows, by sheet name. */
function sheets(file: Uint8Array): Map<string, string[][]> {
  if (file.length > MAX_FILE) throw new InputError("That file is too big to be LinkedIn's export");
  let parts: Record<string, Uint8Array>;
  try {
    parts = unzipSync(file, { filter: (f) => /^xl\/(workbook|sharedStrings|_rels\/workbook|worksheets\/)/.test(f.name) && f.originalSize <= MAX_PART });
  } catch {
    throw notIt();
  }
  const read = (name: string) => (parts[name] ? strFromU8(parts[name]) : "");
  const shared = [...read("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map((m) => texts(m[1] ?? ""));
  const targets = new Map([...read("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\s[^>]*>/g)].map(([t]) => [attr(t, "Id"), attr(t, "Target")]));
  const out = new Map<string, string[][]>();
  for (const [tag] of read("xl/workbook.xml").matchAll(/<sheet\s[^>]*>/g)) {
    const xml = read(`xl/${(targets.get(attr(tag, "r:id")) ?? "").replace(/^\/?(xl\/)?/, "")}`);
    const rows = [...xml.matchAll(/<row\s[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)].map((r) => {
      const row: string[] = [];
      for (const c of (r[1] ?? "").matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const col = [...(/r="([A-Z]{1,2})\d/.exec(c[1])?.[1] ?? "A")].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
        const v = /<v>([^<]*)<\/v>/.exec(c[2] ?? "")?.[1] ?? "";
        row[col] = /t="s"/.test(c[1]) ? (shared[Number(v)] ?? "") : /t="inlineStr"/.test(c[1]) ? texts(c[2] ?? "") : plain(v);
      }
      return Array.from(row, (x) => x ?? "");
    });
    out.set(attr(tag, "name").trim().toUpperCase(), rows);
  }
  return out;
}

const count = (s: string | undefined): number | undefined => (/^\d[\d,]*$/.test(s?.trim() ?? "") ? Number(s!.replace(/,/g, "")) : undefined);

function day(s: string | undefined): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s?.trim() ?? "");
  if (!m) return null;
  const iso = `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  const d = new Date(`${iso}T00:00:00Z`);
  // A date that doesn't exist is most likely day/month/year: refuse it rather than file it under the wrong day.
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) throw new InputError("The dates in this file aren't month/day/year. Set LinkedIn's language to English (US) and export again.");
  return iso;
}

/** "1h 3m 8s" as seconds. */
function seconds(s: string | undefined): number | undefined {
  const parts = [...(s ?? "").matchAll(/(\d+)\s*([hms])/g)];
  return parts.length ? parts.reduce((n, [, v, u]) => n + Number(v) * { h: 3600, m: 60, s: 1 }[u as "h" | "m" | "s"], 0) : undefined;
}

const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

/** The rows under a header row, each by its heading. */
function table(rows: string[][] | undefined, first: string): Record<string, string>[] {
  const at = rows?.findIndex((r) => r[0]?.trim() === first) ?? -1;
  if (!rows || at < 0) return [];
  return rows.slice(at + 1).map((r) => Object.fromEntries(rows[at].map((h, i) => [h.trim(), r[i] ?? ""])));
}

/** The long number in a post's address: the same whether LinkedIn calls it a share, a ugcPost or an activity. */
export const linkedinPostId = (s: string) => /(?:share|ugcPost|activity)[-:](\d{15,})/.exec(s)?.[1] ?? null;

export function readLinkedInExport(file: Uint8Array): LinkedInExport {
  const s = sheets(file);
  const days = new Map<string, DayMetrics>();
  const add = (d: string | null, m: DayMetrics) => d && days.set(d, { ...days.get(d), ...clean(m) });

  for (const r of table(s.get("ENGAGEMENT"), "Date")) add(day(r.Date), { views: count(r.Impressions), interactions: count(r.Engagements) });
  if (!days.size) throw notIt();

  const followers = s.get("FOLLOWERS");
  for (const r of table(followers, "Date")) add(day(r.Date), { newFollowers: count(r["New followers"]) });
  const total = followers?.[0];
  add(day(/(\d+\/\d+\/\d{4})/.exec(total?.[0] ?? "")?.[1]), { followers: count(total?.[1]) });

  // People reached can't be added up over days, so the period's number is kept with its length.
  const discovery = s.get("DISCOVERY") ?? [];
  const [from, to] = (discovery[0]?.[1] ?? "").split(" - ").map(day);
  const reached = count(discovery.find((r) => r[0]?.trim() === "Members reached")?.[1]);
  if (from && to && reached !== undefined) add(to, { reached, reachedDays: Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1 });

  // TOP POSTS only counts the exported period; MOST RECENT POSTS has each post's numbers since it went out.
  const posts = table(s.get("MOST RECENT POSTS"), "Post URL").flatMap((r) => {
    const url = r["Post URL"].trim();
    const remoteId = linkedinPostId(url);
    const at = day(r["Post Publish Date"]);
    if (!remoteId || !at || !url.startsWith("https://www.linkedin.com/")) return [];
    const slug = /\/posts\/[^_/]+_(.+?)-(?:share|ugcPost|activity)-\d/.exec(url)?.[1] ?? "";
    return [
      {
        remoteId,
        url,
        title: slug.replace(/-/g, " "),
        kind: r["Post type"].trim(),
        postedAt: new Date(`${at}T00:00:00Z`),
        metrics: clean<PostMetrics>({
          views: count(r.Impressions),
          reached: count(r["Members reached"]),
          likes: count(r.Reactions),
          comments: count(r.Comments),
          shares: count(r.Reposts),
          saves: count(r.Saves),
          avgWatchS: seconds(r["Avg watch time"]),
        }),
      },
    ];
  });
  return { days: [...days].map(([d, metrics]) => ({ day: d, metrics })).sort((a, b) => a.day.localeCompare(b.day)), posts };
}
