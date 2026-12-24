// A sound effect's title, creator and licence live in the name of its stored file, so the credit a
// CC BY sound needs stays with it wherever it's reused. Pure (no server imports).

/** The licences offered: each allows commercial use and editing. Only "by" asks for a credit. */
export const EFFECT_LICENSES = ["cc0", "pdm", "by"] as const;
export type EffectLicense = (typeof EFFECT_LICENSES)[number];

export type EffectInfo = { id: string; title: string; creator: string; license: EffectLicense; version: string };

const PREFIX = "stock/effect~";
const safe = (s: string, max: number) => s.replace(/[^A-Za-z0-9 ._-]+/g, "-").trim().slice(0, max);

/** "Door slam 1.wav" → "Door slam 1" */
export const effectTitle = (raw: string) => raw.replace(/\.(wav|aiff?|mp3|flac|ogg|m4a)$/i, "").trim() || "Sound effect";

export const effectKeyPrefix = (id: string) => `${PREFIX}${id}~`;

export function effectKey(e: EffectInfo): string {
  const title = safe(effectTitle(e.title), 60).replace(/ /g, "_") || "Sound_effect";
  return `${effectKeyPrefix(e.id)}${e.license}-${e.version}~${safe(e.creator, 40).replace(/ /g, "_") || "unknown"}~${title}.mp3`;
}

export function effectFromKey(key: string): EffectInfo | null {
  const m = key.match(/^stock\/effect~([0-9a-f-]{36})~(cc0|pdm|by)-([\d.]+)~([^~/]+)~([^~/]+)\.mp3$/);
  return m ? { id: m[1], license: m[2] as EffectLicense, version: m[3], creator: m[4], title: m[5].replace(/_/g, " ") } : null;
}

export function licenseName(license: EffectLicense, version: string): string {
  return license === "by" ? `CC BY ${version}` : license === "cc0" ? "CC0" : "Public domain";
}

/** The line to publish with a video that uses the effect, or null when its licence doesn't ask for one. */
export function effectCredit(e: EffectInfo): string | null {
  return e.license === "by" ? `“${e.title}” by ${e.creator}, ${licenseName(e.license, e.version)}, https://openverse.org/audio/${e.id}` : null;
}
