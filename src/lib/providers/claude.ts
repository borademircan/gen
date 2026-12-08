import { randomUUID } from "node:crypto";
import { runClaude } from "@/lib/claude-cli";
import type { ModelProvider, ProviderResult } from "./types";

// Read image (canvas): Claude looks at an image and writes text, through Claude Code and your
// Claude plan (see claude-cli.ts), so there is no per-request charge. It runs inside the worker:
// submit starts it, check reports when it's done, result hands the text back as a .txt output.

const SYSTEM = [
  "You read one image and do what the instruction asks: describe it, extract text from it, write a prompt from it, or answer a question about it.",
  "Reply with only the requested text. No preamble, no closing remarks, no markdown headings.",
  "Your reply is passed straight into the next step of a pipeline (often another model's prompt), so keep it clean and self-contained.",
].join(" ");

/** Reads in progress or finished, by job id. A worker restart loses them; the job then fails and can be run again. */
const reads = new Map<string, { done: false } | { done: true; text: string } | { done: true; error: string }>();

/** Write text (canvas): no image; the prompt holds the instruction and the text to work from. */
const WRITE_SYSTEM = [
  "You write or rewrite text as the instruction asks: a script, a caption, a prompt for an image or video model, a summary, a translation.",
  "Reply with only the requested text. No preamble, no closing remarks, no markdown headings, no quotation marks around the whole reply.",
  "Your reply is passed straight into the next step of a pipeline (often another model's prompt or a voice to be spoken), so keep it clean and self-contained.",
].join(" ");
const SPOKEN = "The text will be spoken aloud by a voice, so write it as natural speech: short sentences, no lists, no stage directions, nothing in square brackets.";

export type ReadInputs = { prompt: string; imageAssetId: string | null; write?: { spoken?: boolean } };

export const claudeProvider: ModelProvider = {
  name: "Claude",
  // Sign-in is checked when it runs (a missing sign-in fails the job with a message saying how to fix it).
  configured: () => true,

  async submit(_model, inputs, opts) {
    const i = inputs as ReadInputs;
    if (!i.write && !opts.startImage) throw new Error("Read image needs an image");
    if (i.write && !String(i.prompt ?? "").trim()) throw new Error("There's nothing to write from");
    const jobId = randomUUID();
    reads.set(jobId, { done: false });
    const ask = i.write
      ? { prompt: i.prompt, systemPrompt: i.write.spoken ? `${WRITE_SYSTEM} ${SPOKEN}` : WRITE_SYSTEM }
      : { prompt: i.prompt, images: [opts.startImage!], systemPrompt: SYSTEM };
    runClaude({ ...ask, maxTurns: 1, effort: "low" })
      .then(({ text }) => reads.set(jobId, text ? { done: true, text } : { done: true, error: "Claude didn't write anything" }))
      .catch((e: unknown) => reads.set(jobId, { done: true, error: e instanceof Error ? e.message : String(e) }));
    return { jobId };
  },

  async check(_model, jobId) {
    const r = reads.get(jobId);
    if (!r) return { state: "failed", error: "The worker restarted while Claude was reading. Run the node again." };
    if (!r.done) return { state: "pending" };
    if ("error" in r) {
      reads.delete(jobId);
      return { state: "failed", error: r.error };
    }
    return { state: "done" };
  },

  async result(_model, jobId): Promise<ProviderResult> {
    const r = reads.get(jobId);
    reads.delete(jobId);
    if (!r?.done || !("text" in r)) throw new Error("Claude's reply is no longer available. Run the node again.");
    return { outputs: [{ data: Buffer.from(r.text, "utf8"), contentType: "text/plain" }] };
  },
};
