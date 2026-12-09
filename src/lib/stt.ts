import "server-only";
import { InputError } from "@/lib/generations";

// Local speech-to-text (services/stt: Parakeet TDT 0.6B v3 on the CPU). Audio and text never
// leave the server and are never logged.

export const STT_MAX_BYTES = 25 * 1024 * 1024;

/** STT_URL is unset or the service can't be reached. */
export class SttUnavailableError extends Error {
  constructor() {
    super("Dictation isn't set up on this server");
  }
}

export type Transcript = { text: string; seconds: number };

export async function transcribe(audio: ArrayBuffer, contentType: string): Promise<Transcript> {
  const base = process.env.STT_URL;
  if (!base) throw new SttUnavailableError();
  let res: Response;
  try {
    res = await fetch(new URL("/transcribe", base), {
      method: "POST",
      body: audio,
      headers: { "Content-Type": contentType || "application/octet-stream" },
      // Up to 10 minutes of audio; generous so a long clip isn't cut off mid-decode.
      signal: AbortSignal.timeout(5 * 60 * 1000),
    });
  } catch {
    throw new SttUnavailableError();
  }
  const body = (await res.json().catch(() => null)) as Partial<Transcript> & { error?: string } | null;
  if (res.status === 400 || res.status === 413) throw new InputError(body?.error ?? "Could not read the audio");
  if (!res.ok || typeof body?.text !== "string") throw new SttUnavailableError();
  return { text: body.text, seconds: typeof body.seconds === "number" ? body.seconds : 0 };
}
