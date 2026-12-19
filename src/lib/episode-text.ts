import { platformOf, statusOf } from "@/lib/calendar-shared";

/** What the episode text needs from an episode (EpisodeView has all of it). */
export type EpisodeTextFields = {
  number: number;
  title: string;
  mainIdea: string;
  script: string;
  status: string;
  publishOn: string | null;
  publishedUrl: string;
  platforms: string[];
  captions: Record<string, Record<string, string>>;
};

/** One linked item in the zip: its role folder, its name, and its files (or why it has none). */
export type EpisodeFileNote = { role: string; label: string; paths: string[]; missing?: string };

/**
 * An episode's text as Markdown, for the download zip: its details, main idea, script, each
 * platform's caption fields (hashtags and tags included), and a list of the files beside it.
 */
export function episodeText(e: EpisodeTextFields, seriesName: string, files: EpisodeFileNote[]): string {
  const out: string[] = [`# Ep ${e.number}${e.title ? `: ${e.title}` : ""}`, ""];
  const detail = (label: string, value: string) => value && out.push(`- **${label}:** ${value}`);
  detail("Series", seriesName);
  detail("Status", statusOf(e.status).label);
  detail("Publish on", e.publishOn ?? "");
  detail("Published at", e.publishedUrl);
  detail("Platforms", e.platforms.map((k) => platformOf(k)?.label ?? k).join(", "));

  const section = (title: string, body: string) => body.trim() && out.push("", `## ${title}`, "", body.trim());
  section("Main idea", e.mainIdea);
  section("Script", e.script);

  // The episode's platforms first, in its order, then any other platform that still has text.
  const keys = [...e.platforms, ...Object.keys(e.captions).filter((k) => !e.platforms.includes(k))];
  const withText = keys.filter((k) => Object.values(e.captions[k] ?? {}).some((v) => v.trim()));
  if (withText.length) {
    out.push("", "## Captions");
    for (const k of withText) {
      const p = platformOf(k);
      out.push("", `### ${p?.label ?? k}`);
      const fields = e.captions[k] ?? {};
      // Fields in the platform's own order; any unknown field after them.
      const order = [...(p?.fields.map((f) => f.key) ?? []), ...Object.keys(fields).filter((f) => !p?.fields.some((x) => x.key === f))];
      for (const f of order) {
        const v = fields[f]?.trim();
        if (v) out.push("", `**${p?.fields.find((x) => x.key === f)?.label ?? f}**`, "", v);
      }
    }
  }

  if (files.length) {
    out.push("", "## Files", "");
    for (const f of files) {
      if (f.missing) out.push(`- ${f.role}: ${f.label} (${f.missing})`);
      else for (const path of f.paths) out.push(`- ${f.role}: ${f.label} → \`${path}\``);
    }
  }
  return `${out.join("\n")}\n`;
}
