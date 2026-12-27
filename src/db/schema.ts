import {
  bigint,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import type { DayMetrics, PostMetrics } from "../lib/social/shared";
import { NOTIFICATION_KINDS } from "../lib/notifications-shared";

// Money is stored as integer micro-dollars (1 USD = 1_000_000) to avoid float drift.

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
});

export const loginTokens = pgTable("login_tokens", {
  tokenHash: text("token_hash").primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
});

export type ModelPricing = {
  // "mtoken" = USD per million tokens (BytePlus video models); "step" = per training step;
  // "kchar" = per 1,000 characters of text (text-to-speech).
  unit: "megapixel" | "image" | "second" | "mtoken" | "step" | "kchar";
  /** Default rate, used when no entry in `rates` matches. */
  usd: number;
  /** Rates that depend on resolution and/or audio. First match wins; an omitted field matches anything. */
  rates?: { resolution?: string; audio?: boolean; usd: number }[];
  // fal bills megapixels rounded up per image.
  roundUp?: boolean;
  /** Per-second video only: a charge per started minute on top (e.g. music billed by the minute), optionally only with audio. */
  perStartedMinute?: { audio?: boolean; music?: boolean; usd: number };
};

export type ModelCapabilities = {
  imageSizes?: string[];
  /** LoRA weights always applied by this model (e.g. 360° panoramas), and the phrase that triggers them. */
  builtInLora?: { url: string; scale: number; trigger: string };
  /** 360° equirectangular panoramas: the worker seals the left/right seam (lib/panorama), and Gen shows them in a 360° viewer. */
  panorama?: boolean;
  aspectRatios?: string[]; // image models that take aspect_ratio instead of image_size
  maxImages?: number;
  supportsAudio?: boolean;
  /** Clips always come with sound: the provider has no switch for it. */
  alwaysAudio?: boolean;
  /** Animation: sound is a voice-over (which can take your own lines) and background music, switched separately. */
  supportsVoiceScript?: boolean;
  // Video models
  resolutions?: string[];
  ratios?: string[];
  minDuration?: number;
  maxDuration?: number;
  /** Discrete allowed durations, when the model doesn't take any value in a range. */
  durations?: number[];
  /** Pixel-size table used for token estimates (BytePlus). */
  sizeTable?: "seedance20" | "seedance25";
  supportsStartImage?: boolean;
  /** Separate provider endpoint used when a start image is given (fal). */
  startImageEndpoint?: string;
  /** With a start image, the output takes the image's aspect ratio (no ratio choice). */
  startImageForcesRatio?: boolean;
  /** Shown next to the start-image picker, e.g. provider restrictions. */
  startImageNote?: string;
  /** Can also end on a given image (first and last frame). */
  supportsEndImage?: boolean;
  /** Separate provider endpoint used when an end image is given (fal Veo). */
  endImageEndpoint?: string;
  /** Accepts reference images for a consistent character (image models). */
  supportsReferences?: boolean;
  /** Separate provider endpoint used when reference images are sent (fal). */
  referenceEndpoint?: string;
  /** Most reference images we send in one request. */
  maxReferences?: number;
  /** Provider refuses start images showing real human faces, so character videos can't use it. */
  rejectsFaces?: boolean;
  /** Image model that applies a character's trained LoRA. */
  supportsLora?: boolean;
  /** Only usable with a character that has a trained LoRA (hidden otherwise). */
  requiresLora?: boolean;
  /** Inpainting: redraws only the painted (white) part of one image's mask. Hidden from model pickers. */
  requiresMask?: boolean;
  /** Only edits an existing image (Edit image's Revise); hidden from model pickers. */
  editOnly?: boolean;
  /** A one-step tool on Edit image (no instruction): upscale or remove the background. Not offered for Revise. */
  tool?: "upscale" | "remove-background";
  /** Internal models (Studio's render): never offered in model pickers. */
  hidden?: boolean;
  /** Training models: allowed step counts. */
  trainingSteps?: number[];
  /** Text-to-speech models: voices on offer. */
  voices?: { id: string; label: string }[];
  /** Most characters of text per request (text-to-speech). */
  maxChars?: number;
  /** Talking-video models: longest audio they accept, in seconds. */
  maxSeconds?: number;
};

export const models = pgTable("models", {
  id: text("id").primaryKey(), // our id, e.g. "flux-schnell"
  provider: text("provider", { enum: ["fal", "byteplus", "elevenlabs", "claude", "replicate", "animation", "studio", "suno", "mock"] }).notNull(),
  endpoint: text("endpoint").notNull(), // provider endpoint id, e.g. "fal-ai/flux/schnell"
  kind: text("kind", { enum: ["image", "video", "lipsync", "tts", "train", "llm"] }).notNull(),
  name: text("name").notNull(),
  description: text("description"),
  tier: text("tier", { enum: ["budget", "premium"] }).notNull(),
  pricing: jsonb("pricing").$type<ModelPricing>().notNull(),
  capabilities: jsonb("capabilities").$type<ModelCapabilities>().notNull().default({}),
  // Where the price came from and when it was checked.
  priceSource: text("price_source"),
  enabled: boolean("enabled").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const generations = pgTable(
  "generations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    kind: text("kind", { enum: ["image", "video", "lipsync", "tts", "train", "llm"] }).notNull(),
    modelId: text("model_id")
      .notNull()
      .references(() => models.id),
    inputs: jsonb("inputs").$type<Record<string, unknown>>().notNull(),
    status: text("status", {
      enum: ["queued", "running", "finalizing", "succeeded", "failed"],
    })
      .notNull()
      .default("queued"),
    providerJobId: text("provider_job_id"),
    estCostMicros: bigint("est_cost_micros", { mode: "number" }).notNull(),
    costMicros: bigint("cost_micros", { mode: "number" }),
    error: text("error"),
    parentId: uuid("parent_id"),
    // Set when someone moves it to their private library: only they see it, and it leaves the
    // shared Library, the pickers and the Assistant's search. Null = shared with the team.
    privateTo: uuid("private_to").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [index("generations_user_created_idx").on(t.userId, t.createdAt), index("generations_status_idx").on(t.status)],
);

export const assets = pgTable("assets", {
  id: uuid("id").primaryKey().defaultRandom(),
  // Null for files a team member uploaded (e.g. a start frame).
  generationId: uuid("generation_id").references(() => generations.id, { onDelete: "cascade" }),
  uploadedBy: uuid("uploaded_by").references(() => users.id),
  // "text": what a Read image node wrote (a .txt file).
  type: text("type", { enum: ["image", "video", "audio", "text"] }).notNull(),
  storageKey: text("storage_key").notNull(),
  contentType: text("content_type").notNull(),
  width: integer("width"),
  height: integer("height"),
  durationS: integer("duration_s"),
  /** Uploads only: set when its uploader moves it to Private (lib/private.ts), and on a private character's photos. A result's files follow generations.private_to. */
  privateTo: uuid("private_to").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Chained jobs: a job that needs another job's output waits here until it exists. One row per
 * input slot, so a job can wait on several jobs (a canvas node with many inputs). The worker
 * fills each slot from the source's outputs (`outputIndex` picks which one) and submits the
 * job once every slot is filled; if a source fails, the waiting job fails with `failMessage`.
 * Slots name the input they fill: "startAssetId", "audioAssetId", "imageAssetId",
 * "inputImageAssetIds.<n>" for the nth image of an edit, or "promptText.<n>" for text a Read
 * image node wrote, added to the end of the prompt.
 */
export const generationWaits = pgTable(
  "generation_waits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    generationId: uuid("generation_id")
      .notNull()
      .references(() => generations.id, { onDelete: "cascade" }),
    sourceGenerationId: uuid("source_generation_id")
      .notNull()
      .references(() => generations.id, { onDelete: "cascade" }),
    slot: text("slot").notNull(),
    outputIndex: integer("output_index").notNull().default(0),
    filledAssetId: uuid("filled_asset_id").references(() => assets.id, { onDelete: "set null" }),
    failMessage: text("fail_message").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("generation_waits_source_idx").on(t.sourceGenerationId), index("generation_waits_generation_idx").on(t.generationId)],
);

// A person or character reused across generations. Phase 2a: reference images only;
// "lora" mode (trained weights) arrives in Phase 2b.
export const characters = pgTable("characters", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  /** Short appearance notes added to prompts, e.g. "woman in her 30s, short black hair". */
  description: text("description"),
  mode: text("mode", { enum: ["reference", "lora"] }).notNull().default("reference"),
  createdBy: uuid("created_by")
    .notNull()
    .references(() => users.id),
  /** When the creator confirmed they have permission from the person shown. */
  consentConfirmedAt: timestamp("consent_confirmed_at", { withTimezone: true }).notNull(),
  // Phase 2b: trained LoRA weights. loraUrl is fal's hosted copy (used for generation);
  // loraStorageKey is our own copy, re-uploaded to fal if their URL stops working.
  loraUrl: text("lora_url"),
  loraStorageKey: text("lora_storage_key"),
  triggerWord: text("trigger_word"),
  loraTrainedAt: timestamp("lora_trained_at", { withTimezone: true }),
  /** What the person is ("woman", "man", "person"): added after the trigger word in LoRA prompts. */
  subject: text("subject", { enum: ["woman", "man", "person"] }),
  /**
   * BytePlus ModelArk real-human asset ids (asset-…) for this person, added after their likeness
   * was verified and authorized in the ModelArk console. Seedance only accepts real faces this way.
   */
  seedanceAssetIds: jsonb("seedance_asset_ids").$type<string[]>().notNull().default([]),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  /** Set when its owner moves it to Private: only they see it (lib/private.ts). Null = not private. */
  privateTo: uuid("private_to").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const characterImages = pgTable(
  "character_images",
  {
    characterId: uuid("character_id")
      .notNull()
      .references(() => characters.id, { onDelete: "cascade" }),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => assets.id, { onDelete: "cascade" }),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.characterId, t.assetId] })],
);

// API keys entered on the Keys page. Encrypted with AES-256-GCM under KEYS_ENCRYPTION_KEY;
// the plaintext never leaves the server.
export const secrets = pgTable("secrets", {
  name: text("name").primaryKey(), // e.g. "FAL_KEY"
  ciphertext: text("ciphertext").notNull(), // base64(iv | tag | encrypted)
  last4: text("last4").notNull(),
  updatedBy: uuid("updated_by")
    .notNull()
    .references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Who changed which key, and when. Never stores the value.
/** One row (id 1): first-run setup state and settings made in the setup wizard. */
export const appSettings = pgTable("app_settings", {
  id: integer("id").primaryKey().default(1),
  setupCompletedAt: timestamp("setup_completed_at", { withTimezone: true }),
  /** The wizard step to reopen at. */
  setupStep: text("setup_step"),
  /** sha256 of the one-time setup code printed to the log; only used while there's no account. */
  setupCodeHash: text("setup_code_hash"),
  setupCodeExpiresAt: timestamp("setup_code_expires_at", { withTimezone: true }),
  setupCodeAttempts: integer("setup_code_attempts").notNull().default(0),
  /** Sender for sign-in emails; overrides MAIL_FROM in .env. */
  mailFrom: text("mail_from"),
  /** Fast or Best: how hard Claude thinks before everything it writes in Gen (lib/claude-quality). */
  claudeQuality: text("claude_quality", { enum: ["fast", "best"] }).notNull().default("fast"),
  /** Last test of each connection (Claude, each key, email), shown on the Keys page. */
  checks: jsonb("checks").$type<Record<string, { ok: boolean | null; message: string; at: string }>>().notNull().default({}),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const secretEvents = pgTable("secret_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  action: text("action", { enum: ["set", "remove"] }).notNull(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// A presenter persona that turns ideas into talking clips: a face (portrait image), a voice,
// and how they talk. Optionally linked to a character for new portraits.
export const avatars = pgTable("avatars", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  portraitAssetId: uuid("portrait_asset_id")
    .notNull()
    .references(() => assets.id),
  characterId: uuid("character_id").references(() => characters.id, { onDelete: "set null" }),
  voiceModelId: text("voice_model_id")
    .notNull()
    .references(() => models.id),
  voice: text("voice").notNull(),
  bio: text("bio"),
  tone: text("tone"),
  style: text("style"),
  createdBy: uuid("created_by")
    .notNull()
    .references(() => users.id),
  /** Set when its owner moves it to Private: only they see it (lib/private.ts). Null = not private. */
  privateTo: uuid("private_to").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// An avatar's images, in order. The first is the default face, and it is mirrored in
// avatars.portrait_asset_id, so code that only knows the portrait keeps working.
export const avatarImages = pgTable(
  "avatar_images",
  {
    avatarId: uuid("avatar_id")
      .notNull()
      .references(() => avatars.id, { onDelete: "cascade" }),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => assets.id, { onDelete: "cascade" }),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.avatarId, t.assetId] })],
);

// One-click apps (Phase 4). The recipe JSON comes from apps/*.json and is validated by
// src/lib/apps.ts before it's stored; adding an app needs no code change.
export const apps = pgTable("apps", {
  slug: text("slug").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  recipe: jsonb("recipe").$type<Record<string, unknown>>().notNull(),
  enabled: boolean("enabled").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
});

// AI assistant (Phase 5). Messages keep Claude's content blocks exactly as returned, because
// the conversation is replayed to the API unchanged (thinking blocks must not be edited).
export const agentSessions = pgTable("agent_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull().default("New chat"),
  /** The page it was started on (a path in the app); that page opens it again. */
  page: text("page"),
  /** The Claude Code session this chat resumes (the conversation itself lives with Claude Code). */
  cliSessionId: text("cli_session_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const agentMessages = pgTable(
  "agent_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => agentSessions.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["user", "assistant"] }).notNull(),
    content: jsonb("content").$type<unknown[]>().notNull(),
    costMicros: bigint("cost_micros", { mode: "number" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("agent_messages_session_idx").on(t.sessionId, t.createdAt)],
);

// A paid action the assistant proposed. It runs only through run_quote, after the person has
// sent a message (their approval) since the quote was made, and only once.
export const agentQuotes = pgTable("agent_quotes", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id")
    .notNull()
    .references(() => agentSessions.id, { onDelete: "cascade" }),
  tool: text("tool").notNull(),
  args: jsonb("args").$type<Record<string, unknown>>().notNull(),
  estMicros: bigint("est_micros", { mode: "number" }).notNull(),
  summary: text("summary").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  generationIds: jsonb("generation_ids").$type<string[]>(),
});

// Skills: step-by-step instructions for the assistant, started with their slash command (/command).
// A step's `check` is where the person stays in the loop: "ask" before it, "review" after it.
export type SkillStep = { text: string; check: "none" | "ask" | "review" };
export const skills = pgTable(
  "skills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    command: text("command").notNull(),
    description: text("description").notNull().default(""),
    steps: jsonb("steps").$type<SkillStep[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("skills_user_command_idx").on(t.userId, t.command)],
);

// Node canvas boards (Phase 6). `graph` is the editor's state (nodes with positions, edges,
// viewport); `results` maps a node id to the generation that last produced its output.
export const canvases = pgTable("canvases", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull().default("Untitled board"),
  graph: jsonb("graph").$type<{ nodes: unknown[]; edges: unknown[]; viewport?: unknown }>().notNull().default({ nodes: [], edges: [] }),
  results: jsonb("results").$type<Record<string, string>>().notNull().default({}),
  /** Set when its owner moves it to Private: only they see it (lib/private.ts). Null = not private. */
  privateTo: uuid("private_to").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Studio: a video edited from library clips, images, color screens and title cards, with transitions
// between them. `timeline` is the editor's state (lib/studio-timeline.ts); rendering it makes a video job.
export const studioProjects = pgTable("studio_projects", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull().default("Untitled video"),
  timeline: jsonb("timeline").$type<Record<string, unknown>>().notNull(),
  /** Set when its owner moves it to Private: only they see it (lib/private.ts). Null = not private. */
  privateTo: uuid("private_to").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Designs: still images built from layers (images, text, shapes, lines). `doc` is the layer list
// (lib/design-doc.ts); exporting it makes an image job that the worker draws to a PNG.
export const designs = pgTable("designs", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull().default("Untitled design"),
  doc: jsonb("doc").$type<Record<string, unknown>>().notNull(),
  /** Set when its owner moves it to Private: only they see it (lib/private.ts). Null = not private. */
  privateTo: uuid("private_to").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// 3D pages: interactive three.js pages Claude writes from a prompt (lib/three). The page runs in a
// sandbox when viewed; a change makes a new page (parentId = the one it was made from).
export const threePages = pgTable("three_pages", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  parentId: uuid("parent_id"),
  prompt: text("prompt").notNull(),
  title: text("title").notNull().default(""),
  html: text("html"),
  /**
   * What it is: "three" a three.js page to orbit, "panorama" a three.js 360° world, "blender" a Blender
   * model (source is its script, html the model viewer, render_key its Cycles still).
   */
  engine: text("engine", { enum: ["three", "panorama", "blender"] }).notNull().default("three"),
  source: text("source"),
  renderKey: text("render_key"),
  /** A small still for the 3D list: a screenshot of the page (a Blender model's render, made smaller). */
  thumbKey: text("thumb_key"),
  status: text("status", { enum: ["pending", "ready", "failed"] }).notNull().default("pending"),
  error: text("error"),
  /** Who can open its share link (/s/3d/<share_token>): nobody, anyone with the link, or anyone with the link and the password. */
  shareMode: text("share_mode", { enum: ["off", "public", "password"] }).notNull().default("off"),
  shareToken: text("share_token").unique(),
  /** The share password, scrypt-hashed ("salt:hash" in hex). */
  sharePassword: text("share_password"),
  /** Set when its owner moves it to Private: only they see it (lib/private.ts). Null = not private. */
  privateTo: uuid("private_to").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Pages: webpages Claude writes from a prompt (lib/webpages). A page runs in a sandbox when viewed; a
// revision makes a new page (parentId = the one it was made from), so earlier versions stay.
export const webPages = pgTable("web_pages", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  parentId: uuid("parent_id"),
  prompt: text("prompt").notNull(),
  title: text("title").notNull().default(""),
  html: text("html"),
  /** A small still for the Pages list: the top of the page. */
  thumbKey: text("thumb_key"),
  status: text("status", { enum: ["pending", "ready", "failed"] }).notNull().default("pending"),
  error: text("error"),
  /** Set when its owner moves it to Private: only they see it (lib/private.ts). Null = not private. */
  privateTo: uuid("private_to").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Calendar: a series (a run of episodes, e.g. a YouTube playlist) and its episodes. Each episode
// has a number in its series, a status from idea to published, and a publish day (lib/calendar.ts).
export const series = pgTable("series", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  color: text("color").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const episodes = pgTable(
  "episodes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seriesId: uuid("series_id")
      .notNull()
      .references(() => series.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    title: text("title").notNull().default(""),
    mainIdea: text("main_idea").notNull().default(""),
    script: text("script").notNull().default(""),
    status: text("status").notNull().default("idea"),
    // A day, not a moment: "2026-12-22". Null until it is scheduled.
    publishOn: date("publish_on", { mode: "string" }),
    publishedUrl: text("published_url").notNull().default(""),
    // Where it's posted (keys of lib/calendar-shared.ts CAPTION_PLATFORMS), in the person's order.
    platforms: jsonb("platforms").$type<string[]>().notNull().default(["youtube", "linkedin"]),
    // Text posted with the video, per platform (lib/calendar-shared.ts CAPTION_PLATFORMS).
    captions: jsonb("captions").$type<Record<string, Record<string, string>>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("episodes_series_idx").on(t.seriesId, t.number), index("episodes_publish_idx").on(t.publishOn)],
);

// What an episode is made of: library items, designs and Studio videos, each with a role
// (video, thumbnail, voice or other). The item stays where it is; this only links it.
export const episodeItems = pgTable(
  "episode_items",
  {
    episodeId: uuid("episode_id")
      .notNull()
      .references(() => episodes.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    itemId: uuid("item_id").notNull(),
    role: text("role").notNull(),
    /**
     * The channel it's for (a caption platform key, e.g. "linkedin"); "" for every channel. Posting to
     * a channel uses that channel's own items when it has any, the episode's general ones otherwise.
     */
    platform: text("platform").notNull().default(""),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.episodeId, t.kind, t.itemId, t.platform] }), index("episode_items_item_idx").on(t.kind, t.itemId)],
);

/**
 * Instagram accounts and Facebook Pages a person connected, to post their episodes to. The token is
 * encrypted like the keys on the Keys page (lib/secrets.ts seal) and never leaves the server.
 */
export const socialAccounts = pgTable(
  "social_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    platform: text("platform", { enum: ["instagram", "facebook", "linkedin", "youtube"] }).notNull(),
    /** The platform's own id: the Instagram professional account, the Page, the LinkedIn member, or the YouTube channel. */
    remoteId: text("remote_id").notNull(),
    name: text("name").notNull(),
    tokenCipher: text("token_cipher").notNull(),
    /** When the token was last issued or renewed; and when it stops working (null: no set date). */
    tokenAt: timestamp("token_at", { withTimezone: true }).notNull().defaultNow(),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    /** Meta refused the token: posting waits until the person connects again. */
    needsReconnect: boolean("needs_reconnect").notNull().default(false),
    /** Analytics (Instagram and YouTube, fetched by the worker): last fetched, why the last try failed, and when to try next. */
    statsAt: timestamp("stats_at", { withTimezone: true }),
    statsError: text("stats_error"),
    statsNextAt: timestamp("stats_next_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("social_accounts_user_remote_idx").on(t.userId, t.platform, t.remoteId)],
);

/**
 * An episode going out on one platform, at most one per platform. The text and files are read from the
 * episode when it goes out. The worker moves it along (lib/social/runner.ts); this row is the only
 * record of what is due, so nothing is lost if the worker restarts.
 */
export const socialPosts = pgTable(
  "social_posts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    episodeId: uuid("episode_id")
      .notNull()
      .references(() => episodes.id, { onDelete: "cascade" }),
    platform: text("platform", { enum: ["instagram", "facebook", "linkedin", "youtube", "youtube_shorts"] }).notNull(),
    /**
     * "" for the episode's post on this platform (one at most); "A" or "B" for one version of an Instagram
     * trial (A/B tests), each with its own video (linked for the channel "instagram:A" or "instagram:B").
     */
    variant: text("variant", { enum: ["", "A", "B"] }).notNull().default(""),
    /** Instagram trial reel: shown to non-followers first (trial_params, graduated by hand in the app). */
    trial: boolean("trial").notNull().default(false),
    // Kept without its account when that is disconnected, so what went out stays on record.
    accountId: uuid("account_id").references(() => socialAccounts.id, { onDelete: "set null" }),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull(),
    // What each one means: lib/social/shared.ts POST_STATUSES.
    status: text("status", { enum: ["scheduled", "preparing", "publishing", "confirming", "published", "failed", "check"] }).notNull().default("scheduled"),
    /** When the worker looks at it next, and how often this step has been tried. */
    nextAt: timestamp("next_at", { withTimezone: true }).notNull(),
    attempts: integer("attempts").notNull().default(0),
    /** When the current step began, to give up on one that never ends. */
    stepAt: timestamp("step_at", { withTimezone: true }).notNull().defaultNow(),
    /** What was uploaded before publishing: Instagram's container, LinkedIn's image or video, or YouTube's private video. */
    containerId: text("container_id"),
    /** Labelled as made with AI: YouTube's own label, elsewhere a caption line (see AI_LABEL in lib/social/shared.ts). */
    altered: boolean("altered").notNull().default(false),
    /** YouTube: the playlist the video is added to once it's public (the channel's own playlist id). */
    playlistId: text("playlist_id"),
    /** The post's id on the platform, once it's out. */
    remoteId: text("remote_id"),
    url: text("url"),
    error: text("error"),
    /** The first comment, posted after the post itself. */
    comment: text("comment", { enum: ["none", "pending", "done", "failed"] }).notNull().default("none"),
    commentError: text("comment_error"),
    /**
     * Instagram: also shared to the story once the post is out. null = not asked; "pending" = not
     * started; "made:<ids>" = its frames are being prepared (Instagram's containers, in order); "done";
     * "failed: <why>".
     */
    story: text("story"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  // One post per episode and platform, and one of each version of a trial.
  (t) => [uniqueIndex("social_posts_episode_platform_variant_idx").on(t.episodeId, t.platform, t.variant), index("social_posts_status_next_idx").on(t.status, t.nextAt)],
);

/**
 * Analytics: one row per account and day, and one per post with its numbers since it went out. Kept apart
 * from social_accounts, so the history stays when an account is disconnected. `account` is the
 * platform's own id, or "me" for LinkedIn, whose numbers come from the file it exports.
 */
export const socialDays = pgTable(
  "social_days",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    platform: text("platform", { enum: ["instagram", "facebook", "linkedin", "youtube"] }).notNull(),
    account: text("account").notNull(),
    /** YYYY-MM-DD, in UTC. */
    day: text("day").notNull(),
    metrics: jsonb("metrics").$type<DayMetrics>().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.platform, t.account, t.day] })],
);

export const socialPostStats = pgTable(
  "social_post_stats",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    platform: text("platform", { enum: ["instagram", "facebook", "linkedin", "youtube"] }).notNull(),
    account: text("account").notNull(),
    remoteId: text("remote_id").notNull(),
    url: text("url"),
    title: text("title").notNull().default(""),
    kind: text("kind").notNull().default(""),
    postedAt: timestamp("posted_at", { withTimezone: true }).notNull(),
    metrics: jsonb("metrics").$type<PostMetrics>().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.platform, t.account, t.remoteId] })],
);

/**
 * A/B tests (lib/ab-tests.ts): two versions of a post on one platform, each side read at the same age.
 * "trial": one episode with versions A and B (Instagram trial reels); "pairs": matched pairs of episodes,
 * one gets A and the other B. The deciding metric can't change once the first post is out (lockedAt).
 */
export const abTests = pgTable(
  "ab_tests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Shown as "Test 1" on the calendar: one more than the person's last test. */
    number: integer("number").notNull(),
    name: text("name").notNull(),
    question: text("question").notNull().default(""),
    platform: text("platform", { enum: ["instagram", "linkedin"] }).notNull(),
    kind: text("kind", { enum: ["trial", "pairs"] }).notNull(),
    aLabel: text("a_label").notNull(),
    bLabel: text("b_label").notNull(),
    /** A key of lib/ab-tests-shared.ts AB_METRICS, and which way wins. */
    metric: text("metric").notNull(),
    better: text("better", { enum: ["higher", "lower"] }).notNull(),
    /** Each side is read this long after it went out (72 for trials, 168 for day 7). */
    readAfterHours: integer("read_after_hours").notNull(),
    /** When the first post of the test went out; the metric is fixed from then on. */
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("ab_tests_user_number_idx").on(t.userId, t.number)],
);

/** One pair of a test: the episode that gets A and the one that gets B (the same episode in a trial). */
export const abPairs = pgTable(
  "ab_pairs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    testId: uuid("test_id")
      .notNull()
      .references(() => abTests.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    episodeA: uuid("episode_a").references(() => episodes.id, { onDelete: "set null" }),
    episodeB: uuid("episode_b").references(() => episodes.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("ab_pairs_test_position_idx").on(t.testId, t.position), index("ab_pairs_a_idx").on(t.episodeA), index("ab_pairs_b_idx").on(t.episodeB)],
);

/**
 * One side of a pair once its post is out: when it's due to be read, and the snapshot of its numbers at
 * that age. The snapshot is written once and never overwritten by later totals; a number that couldn't
 * be fetched is null, and the person may type it in (listed in `manual`).
 */
export const abResults = pgTable(
  "ab_results",
  {
    pairId: uuid("pair_id")
      .notNull()
      .references(() => abPairs.id, { onDelete: "cascade" }),
    side: text("side", { enum: ["A", "B"] }).notNull(),
    /** The post this side is read from (kept when the post row goes), and its id on the platform. */
    postId: uuid("post_id").references(() => socialPosts.id, { onDelete: "set null" }),
    remoteId: text("remote_id"),
    url: text("url"),
    postedAt: timestamp("posted_at", { withTimezone: true }),
    dueAt: timestamp("due_at", { withTimezone: true }),
    /** The numbers at the read age, by metric key (lib/ab-tests-shared.ts); null = couldn't be had. */
    metrics: jsonb("metrics").$type<Record<string, number | null>>(),
    /** Metric keys the person typed in. */
    manual: jsonb("manual").$type<string[]>().notNull().default([]),
    /** When the snapshot was taken, and how old the post was then (hours). */
    takenAt: timestamp("taken_at", { withTimezone: true }),
    ageHours: real("age_hours"),
    /** Why fetching failed, how often it was tried, and when to try next. */
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    nextAt: timestamp("next_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.pairId, t.side] }), index("ab_results_next_idx").on(t.nextAt)],
);

// Shared team folders in the library.
// A folder with no parent is a project; a folder with a parent sits inside that project.
export const folders = pgTable("folders", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  parentId: uuid("parent_id").references((): AnyPgColumn => folders.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by")
    .notNull()
    .references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const folderGenerations = pgTable(
  "folder_generations",
  {
    folderId: uuid("folder_id")
      .notNull()
      .references(() => folders.id, { onDelete: "cascade" }),
    generationId: uuid("generation_id")
      .notNull()
      .references(() => generations.id, { onDelete: "cascade" }),
    addedBy: uuid("added_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.folderId, t.generationId] })],
);

// Designs and Studio videos filed in a project or folder. Both are private to their owner, so a
// folder shows each person only their own.
export const folderDesigns = pgTable(
  "folder_designs",
  {
    folderId: uuid("folder_id")
      .notNull()
      .references(() => folders.id, { onDelete: "cascade" }),
    designId: uuid("design_id")
      .notNull()
      .references(() => designs.id, { onDelete: "cascade" }),
    addedBy: uuid("added_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.folderId, t.designId] })],
);

export const folderStudioProjects = pgTable(
  "folder_studio_projects",
  {
    folderId: uuid("folder_id")
      .notNull()
      .references(() => folders.id, { onDelete: "cascade" }),
    studioProjectId: uuid("studio_project_id")
      .notNull()
      .references(() => studioProjects.id, { onDelete: "cascade" }),
    addedBy: uuid("added_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.folderId, t.studioProjectId] })],
);

// The source of truth for spend tracking. One row per finished paid call.
export const spendLedger = pgTable(
  "spend_ledger",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    // Kept (with no link) when the generation is deleted from the Library, so spend history stays whole.
    generationId: uuid("generation_id").references(() => generations.id, { onDelete: "set null" }),
    amountMicros: bigint("amount_micros", { mode: "number" }).notNull(),
    // "list-price" = computed from the provider's published price, "simulated" = mock provider.
    basis: text("basis", { enum: ["list-price", "simulated"] }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("spend_user_created_idx").on(t.userId, t.createdAt), index("spend_created_idx").on(t.createdAt)],
);

export type User = typeof users.$inferSelect;
export type Model = typeof models.$inferSelect;
export type Generation = typeof generations.$inferSelect;
export type Asset = typeof assets.$inferSelect;
export type Folder = typeof folders.$inferSelect;
export type Character = typeof characters.$inferSelect;
export type Avatar = typeof avatars.$inferSelect;

// Personal keys for connecting Gen to Claude (claude.ai and its apps) as a custom connector.
// Only a hash of the key is stored; it's shown once, when made.
export const connectorKeys = pgTable("connector_keys", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  keyHash: text("key_hash").notNull().unique(),
  last4: text("last4").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});

// OAuth for the connector (ChatGPT and Claude sign in this way instead of a pasted key). Apps register
// themselves (dynamic client registration); the tokens they get are connector keys.
export const oauthClients = pgTable("oauth_clients", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  redirectUris: jsonb("redirect_uris").$type<string[]>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A one-time code from the approval page, swapped for a token within 10 minutes. Only its hash is kept. */
export const oauthCodes = pgTable("oauth_codes", {
  codeHash: text("code_hash").primaryKey(),
  clientId: uuid("client_id")
    .notNull()
    .references(() => oauthClients.id, { onDelete: "cascade" }),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri").notNull(),
  codeChallenge: text("code_challenge").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
});

/** The compare list: images and videos picked with "Add to compare" (or by the assistant), shown on /compare. Up to 24 per person. */
export const compareItems = pgTable(
  "compare_items",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => assets.id, { onDelete: "cascade" }),
    /** Its name on the compare page. */
    label: text("label").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.assetId] })],
);

/**
 * Something that happened, for the person's notifications (the bell in the menu): a job finished or
 * failed, a post went out, the Assistant answered, a page was written, an account needs connecting
 * again. `key` names the thing it's about: a newer notification with the same key replaces the older
 * one (a post that failed, then went out, shows once), and comes back as unread.
 */
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: NOTIFICATION_KINDS }).notNull(),
    tone: text("tone", { enum: ["info", "success", "error"] })
      .notNull()
      .default("info"),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    /** A path in the app to open when it's clicked. */
    link: text("link"),
    key: text("key"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("notifications_user_idx").on(t.userId, t.createdAt), uniqueIndex("notifications_user_key_idx").on(t.userId, t.key)],
);
