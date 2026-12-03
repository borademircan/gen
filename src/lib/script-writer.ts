import { runClaude } from "@/lib/claude-cli";
import { InputError } from "@/lib/generations";

// Turns a one-line idea into a short spoken script for an avatar, through Claude Code on your own
// Claude plan (no tools, one reply, low effort: a 15–30 s script is a few hundred words at most).

/** Natural speech runs at about 2.5 words a second. */
export const WORDS_PER_SECOND = 2.5;

export type Persona = {
  name: string;
  bio?: string | null;
  tone?: string | null;
  style?: string | null;
};

export async function writeScript(idea: string, persona: Persona, seconds: number): Promise<string> {
  const topic = idea.trim();
  if (!topic) throw new InputError("Write an idea for the clip");
  if (topic.length > 500) throw new InputError("Keep the idea under 500 characters");
  const words = Math.round(seconds * WORDS_PER_SECOND);

  const system = [
    `You write short spoken scripts for ${persona.name}, an on-camera presenter in a talking-head video.`,
    persona.bio ? `About ${persona.name}: ${persona.bio}` : "",
    persona.tone ? `Tone of voice: ${persona.tone}` : "",
    persona.style ? `Style notes: ${persona.style}` : "",
    `Write about ${words} words (roughly ${seconds} seconds spoken aloud), in first person, as ${persona.name} would say it to camera.`,
    "Output only the words to be spoken: no title, stage directions, emojis, hashtags, or quotation marks around the whole script.",
  ]
    .filter(Boolean)
    .join("\n");

  const { text } = await runClaude({
    prompt: `Idea for the clip: ${topic}`,
    systemPrompt: system,
    maxTurns: 1,
    effort: "low",
  });
  if (!text) throw new InputError("Claude returned an empty script. Try again, or rephrase the idea.");
  return text;
}
