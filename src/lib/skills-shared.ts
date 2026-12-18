// Skills, the parts the browser needs too: what a skill looks like, its slash command, and the checkpoints.

export type SkillCheck = "none" | "ask" | "review";
export type SkillStep = { text: string; check: SkillCheck };
export type SkillView = { id: string; name: string; command: string; description: string; steps: SkillStep[]; updatedAt: string };

/** Where the person stays in the loop on a step. */
export const SKILL_CHECKS: { value: SkillCheck; label: string; hint: string }[] = [
  { value: "none", label: "Just do it", hint: "The assistant goes straight on to the next step." },
  { value: "ask", label: "Ask me first", hint: "Before this step the assistant asks what it needs and waits for your answer." },
  { value: "review", label: "Let me review", hint: "After this step the assistant shows what it did and waits for your OK." },
];

/** A slash command: lower-case letters, digits and dashes, starting with a letter. */
export const COMMAND = /^[a-z][a-z0-9-]{0,39}$/;
export const MAX_SKILL_STEPS = 30;

/** Turns a name into a command: "Weekly Shorts!" → "weekly-shorts". */
export function commandFrom(name: string): string {
  const c = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^[^a-z]+/, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return c || "skill";
}

/** "/weekly-shorts make 3 of them" → { command: "weekly-shorts", rest: "make 3 of them" }; null if the message isn't a slash command. */
export function parseSlash(text: string): { command: string; rest: string } | null {
  const m = /^\/([a-z][a-z0-9-]{0,39})(?:\s+([\s\S]*))?$/.exec(text.trim());
  return m ? { command: m[1], rest: (m[2] ?? "").trim() } : null;
}
