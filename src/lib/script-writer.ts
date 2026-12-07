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

/** ElevenLabs models that act on bracket audio tags (elevenlabs.io/docs, text-to-speech best practices). */
const TAG_MODELS = new Set(["eleven_v3", "eleven_v4", "eleven_v4_turbo"]);

export function voiceTakesTags(model: { provider: string; endpoint: string } | undefined): boolean {
  return Boolean(model && model.provider === "elevenlabs" && TAG_MODELS.has(model.endpoint));
}

/**
 * Rewrites a script so it sounds like someone talking, not reading: same meaning and length.
 * With tags, it adds a few ElevenLabs audio tags ([sighs], [exhales], [laughs]…); without, it
 * removes any, since other voices would read them aloud.
 */
export async function optimizeScript(script: string, opts: { tags: boolean; persona?: Persona; maxChars: number }): Promise<string> {
  const draft = script.trim();
  if (!draft) throw new InputError("Write a script first");
  const p = opts.persona;
  const system = [
    "You edit scripts for talking-head videos so they sound like a real person speaking to camera, not reading.",
    p ? `The speaker is ${p.name}.${p.bio ? ` About them: ${p.bio}` : ""}${p.tone ? ` Tone: ${p.tone}.` : ""}${p.style ? ` Style: ${p.style}.` : ""}` : "",
    "Keep the meaning, the facts, the first person and the language of the original, and about the same length. Don't add new claims or details about the speaker.",
    "Make it spoken: contractions, short sentences, natural rhythm, the odd fragment or soft restart, ellipses (…) and dashes for pauses, a blank line between thoughts. No filler for its own sake.",
    opts.tags
      ? [
          "The voice is ElevenLabs with audio tags. Add a few tags in square brackets where a real speaker would: breaths and reactions such as [exhales], [sighs], [laughs], [laughs softly], [whispers], and delivery such as [warmly], [softly], [thoughtful], [excited], [serious].",
          "Use them sparingly (about one per sentence or two at most), put each right before the words it affects, and never put anything else in square brackets.",
        ].join(" ")
      : "The voice reads every character aloud, so use no square brackets, stage directions or sound effects; remove any that are there.",
    `Stay under ${opts.maxChars} characters in total.`,
    "Output only the finished script: no title, notes, explanations or quotation marks around it.",
  ]
    .filter(Boolean)
    .join("\n");

  const { text } = await runClaude({ prompt: `Script to edit:\n\n${draft}`, systemPrompt: system, maxTurns: 1, effort: "low" });
  const out = text.trim();
  if (!out) throw new InputError("Claude returned an empty script. Try again.");
  return out.slice(0, opts.maxChars);
}
