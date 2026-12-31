import { z } from "zod";

// Parsed lazily so `next build` works without a full runtime environment.
const schema = z.object({
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  APP_URL: z.string().url(),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),

  // Master key for API keys saved on the Keys page: 32 random bytes, base64 (openssl rand -base64 32).
  KEYS_ENCRYPTION_KEY: z
    .string()
    .optional()
    .refine((v) => !v || Buffer.from(v, "base64").length === 32, "KEYS_ENCRYPTION_KEY must be 32 bytes, base64-encoded"),

  // These can also be saved (encrypted) on the Keys page, which takes precedence.
  FAL_KEY: z.string().optional(),
  REPLICATE_API_TOKEN: z.string().optional(),
  CIVITAI_API_TOKEN: z.string().optional(),
  BYTEPLUS_API_KEY: z.string().optional(),
  BYTEPLUS_BASE_URL: z.string().url().default("https://ark.ap-southeast.bytepluses.com/api/v3"),
  ELEVENLABS_API_KEY: z.string().optional(),
  PEXELS_API_KEY: z.string().optional(),
  OPENVERSE_KEY: z.string().optional(),
  INSTAGRAM_APP: z.string().optional(),
  FACEBOOK_APP: z.string().optional(),
  LINKEDIN_APP: z.string().optional(),
  YOUTUBE_APP: z.string().optional(),
  TIKTOK_APP: z.string().optional(),
  ELEVENLABS_BASE_URL: z.string().url().default("https://api.elevenlabs.io"),
  SUNO_API_KEY: z.string().optional(),
  SUNO_BASE_URL: z.string().url().default("https://api.sunoapi.org"),
  ENABLE_MOCK_PROVIDER: z
    .enum(["0", "1"])
    .default("0")
    .transform((v) => v === "1"),

  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  LOCAL_STORAGE_DIR: z.string().default("./data/media"),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default("auto"),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_PUBLIC_URL: z.string().optional(),

  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().default("Gen <no-reply@localhost>"),

  // Optional: without it, the account is made in the setup wizard. Empty counts as unset.
  OWNER_EMAIL: z.preprocess((v) => (v === "" ? undefined : v), z.string().email().optional()),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

export function env(): Env {
  if (!cached) cached = schema.parse(process.env);
  return cached;
}
