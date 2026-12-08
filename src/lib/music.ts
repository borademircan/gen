import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { Generation, User } from "@/db/schema";
import { reserveAndCreateGeneration } from "@/lib/budget";
import { enqueueOrRelease, InputError } from "@/lib/generations";
import { SUNO_EST_MICROS } from "@/lib/pricing";
import { SUNO_SECONDS, type SunoMusic } from "@/lib/providers/suno";
import { secret } from "@/lib/secrets";

// The Music page: songs and instrumentals made by Suno V6 (through sunoapi.org), two takes a request.
// Simple mode takes a description and Suno writes the rest; custom mode takes lyrics, a style and a title.

export const SUNO_MODEL_ID = "studio-suno";

const songInput = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("simple"),
    description: z.string().trim().min(3, "Describe the song").max(500),
    instrumental: z.boolean().default(false),
  }),
  z.object({
    mode: z.literal("custom"),
    style: z.string().trim().min(2, "Describe the style of music").max(1000),
    lyrics: z.string().trim().max(5000).optional(),
    title: z.string().trim().max(80).optional(),
    instrumental: z.boolean().default(false),
    vocalGender: z.enum(["m", "f"]).nullish(),
    lengthS: z.number().int().min(SUNO_SECONDS.min).max(SUNO_SECONDS.max).default(120),
  }),
]);

/** Starts a Suno song from the Music page. */
export async function createSong(user: User, raw: unknown, opts: { enqueue?: boolean; meta?: Record<string, unknown> } = {}): Promise<Generation> {
  const parsed = songInput.safeParse(raw);
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const s = parsed.data;
  if (!secret("SUNO_API_KEY")) throw new InputError("Suno needs a sunoapi.org key (Keys page)");
  const [model] = await db()
    .select()
    .from(schema.models)
    .where(and(eq(schema.models.id, SUNO_MODEL_ID), eq(schema.models.enabled, true)));
  if (!model) throw new InputError("Suno isn't set up on this server yet (run the seed)");
  const music: SunoMusic =
    s.mode === "simple"
      ? { brief: s.description, description: s.description, seconds: SUNO_SECONDS.max, instrumental: s.instrumental }
      : {
          brief: s.style,
          seconds: s.lengthS,
          instrumental: s.instrumental,
          ...(s.title ? { title: s.title } : {}),
          ...(!s.instrumental && s.lyrics ? { lyrics: s.lyrics } : {}),
          ...(!s.instrumental && s.vocalGender ? { vocalGender: s.vocalGender } : {}),
        };
  if (s.mode === "custom" && !s.instrumental && !s.lyrics) throw new InputError("Add lyrics, switch on Instrumental, or use Simple mode so Suno writes them");
  const generation = await reserveAndCreateGeneration({
    userId: user.id,
    model,
    kind: "tts",
    inputs: { prompt: (s.mode === "custom" && s.title) || (s.mode === "simple" ? s.description : s.style), music, musicPage: true, ...opts.meta },
    estCostMicros: SUNO_EST_MICROS,
  });
  if (opts.enqueue !== false) await enqueueOrRelease(generation);
  return generation;
}
