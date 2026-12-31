import type { SecretName, SecretStatus } from "@/lib/secrets";
import type { AccountPlatform, AccountView } from "@/lib/social/shared";

// How the settings page (/keys) is laid out, and what state each thing on it is in. Plain functions,
// safe in the browser and on the server.

export const TABS = [
  { value: "keys", label: "API keys" },
  { value: "accounts", label: "Accounts" },
  { value: "connector", label: "Connector" },
  { value: "general", label: "General" },
] as const;
export type SettingsTab = (typeof TABS)[number]["value"];
export const tabOf = (v: unknown): SettingsTab => TABS.find((t) => t.value === v)?.value ?? "keys";

/** The API keys tab's cards. The posting apps aren't here: they sit with their platform under Accounts. */
export const KEY_GROUPS: { title: string; keys: SecretName[] }[] = [
  { title: "Claude", keys: ["CLAUDE_CODE_OAUTH_TOKEN"] },
  { title: "Images and video", keys: ["FAL_KEY", "BYTEPLUS_API_KEY", "REPLICATE_API_TOKEN"] },
  { title: "Voice and music", keys: ["ELEVENLABS_API_KEY", "SUNO_API_KEY"] },
  { title: "Extras", keys: ["PEXELS_API_KEY", "OPENVERSE_KEY", "CIVITAI_API_TOKEN"] },
  { title: "Email", keys: ["SMTP_URL"] },
];

export const APP_KEYS: Record<AccountPlatform, SecretName> = {
  instagram: "INSTAGRAM_APP",
  facebook: "FACEBOOK_APP",
  linkedin: "LINKEDIN_APP",
  youtube: "YOUTUBE_APP",
  tiktok: "TIKTOK_APP",
};

/** Where a key is on the page. */
export const tabOfKey = (name: SecretName): SettingsTab => (Object.values(APP_KEYS).includes(name) ? "accounts" : "keys");

/** The name a key's last test is kept under. */
export const checkOf = (name: SecretName) => (name === "CLAUDE_CODE_OAUTH_TOKEN" ? "CLAUDE" : name);

/** A key's help text in parts: what it's for (shown in the row) and how to get it (shown when the row is open). */
export function helpParts(help: string): { optional: boolean; use: string; how: string } {
  const optional = help.startsWith("Optional. ");
  const text = optional ? help.slice("Optional. ".length) : help;
  const end = text.search(/\.\s+[A-Z]/);
  return end < 0 ? { optional, use: text, how: "" } : { optional, use: text.slice(0, end + 1), how: text.slice(end + 1).trim() };
}

export type State = { tone: "success" | "warning" | "danger" | "neutral"; label: string };
type Check = { ok: boolean | null; message: string; at: string } | undefined;

/** Whether a key works, from where it's set and its last test. */
export function keyState(s: Pick<SecretStatus, "name" | "source" | "unreadable">, check: Check): State {
  if (s.unreadable) return { tone: "danger", label: "Can't be read" };
  // Claude can work without a token here (Claude Code signed in on the machine), so only its test says.
  if (s.name === "CLAUDE_CODE_OAUTH_TOKEN") {
    if (check?.ok) return { tone: "success", label: "On" };
    if (check?.ok === false && s.source !== "missing") return { tone: "danger", label: "Not working" };
    return { tone: "neutral", label: check ? "Off" : "Not checked" };
  }
  if (s.source === "missing") return { tone: "neutral", label: "Not set" };
  if (check?.ok === false) return { tone: "danger", label: "Not working" };
  return { tone: "success", label: "On" };
}

const SOON_MS = 7 * 24 * 60 * 60_000;

/** Whether an account can be posted to, with the day a sign-in that can't renew itself ends. */
export function accountState(a: Pick<AccountView, "needsReconnect" | "endsAt">, now = new Date()): State {
  if (a.needsReconnect) return { tone: "danger", label: "Sign-in ended, connect again" };
  if (!a.endsAt) return { tone: "success", label: "Connected" };
  const soon = new Date(a.endsAt).getTime() - now.getTime() < SOON_MS;
  return { tone: soon ? "warning" : "success", label: `Connect again by ${a.endsAt.slice(0, 10)}` };
}

/** A time both the server and the browser write the same way. */
export const when = (d: Date | string) => `${new Date(d).toISOString().slice(0, 16).replace("T", " ")} UTC`;
