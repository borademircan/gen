import { createSdkMcpServer, tool, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { getApp, listApps, planApp, runApp } from "@/lib/apps";
import { getAvatar, listAvatars } from "@/lib/avatars";
import { quoteDryRun, type QuotePart } from "@/lib/budget";
import { createBoardFromNodes, getCanvas, listCanvases, quoteCanvas, resultViews, runCanvas, type SavedGraph } from "@/lib/canvases";
import { listCharacters } from "@/lib/characters";
import { lookupLoraLink, searchLoras, type LoraHit } from "@/lib/loras";
import { refreshSecrets } from "@/lib/secrets";
import { runClaude } from "@/lib/claude-cli";
import {
  createImageGeneration,
  createTalkGeneration,
  createVideoGeneration,
  getGenerationView,
  InputError,
  listGenerations,
  listModels,
} from "@/lib/generations";
import { formatUsd } from "@/lib/pricing";

// The AI assistant (Phase 5). Claude runs through Claude Code on your own Claude plan (see
// claude-cli.ts) and works only through this app's tools: it can look things up freely, but
// anything that costs money is only *quoted*. A quote runs (run_quote) only after you have sent a
// message since the quote was made, and only once. Quotes go through the same checks as the real
// thing (a dry run), so a quote that is shown is one that will start.

const { agentSessions, agentMessages, agentQuotes } = schema;

/** Model calls per message; each tool round trip is one. */
const MAX_STEPS = 8;
/** A quote older than this has to be made again (models or prices may have changed). */
const QUOTE_TTL_MS = 60 * 60 * 1000;
export const MAX_MESSAGE_CHARS = 4000;
const SERVER = "gen";

type ToolResult = { content: string; isError?: boolean };
type Ctx = { user: User; sessionId: string };

// ---------- Tools ----------

const SYSTEM = `You are the assistant inside Gen, a personal AI studio for making images, videos and talking-avatar clips.

You help people plan and make media: suggest prompts, pick models, find past work in the library, and start jobs for them.

Money rules (the server enforces these; follow them in what you say too):
- Anything that costs money is first quoted with a quote_* tool. Show the person the quote (what will be made, the model, and the estimated cost) and ask them to approve it, then stop and wait for their reply.
- Only call run_quote after the person has clearly approved that quote in a message sent after the quote. Never run a quote on your own initiative, and never treat an earlier general instruction ("just make it") as approval of a later quote.
- Estimates are the providers' list prices; the final charge can differ a little.

Working rules:
- Look up ids with the list/search tools; never guess a model, character, avatar, app or asset id.
- If a quote tool returns an error, fix the inputs (or explain the problem) rather than repeating the same call.
- After run_quote succeeds, say what was started; the results appear in the Library as they finish.
- Be brief. Write prompts for image and video models as concrete visual descriptions.
- The chat renders Markdown (GitHub style: lists, bold, tables, links, code). Use it where it helps, e.g. a table to compare models; keep it compact. Link generations as [label](/library/<id>).

Boards (the Canvas): a board is a pipeline of connected nodes. Look at them with list_boards and get_board; link a board as [name](/canvas/<id>).
- quote_board prices running a whole board, one node (mode "node": it and what feeds it), or a node and everything after it (mode "from"). Unchanged nodes are reused at no cost, so a re-run only pays for what changed. Running follows the same quote-then-approve rules.
- create_board builds a NEW board from nodes and connections (it costs nothing and runs nothing). You can't edit an existing board; make a new one instead. After creating one, link it and offer to quote it.
- Node types and their data (ids from list_models / list_characters / search_library):
  - text: { text }. Output "text"; connect to a prompt or script input.
  - image-asset: { assetId } (a library image), or { ask: true, label } to leave it for the person to pick. Output "image".
  - character: { characterId }. Output "character".
  - lora: { url, name, triggerWords, scale } from search_loras (scale 0.4–1.2, default 0.8; lower keeps a character's face). A style or concept LoRA from Civitai / Hugging Face. Output "lora"; connect to an image node's loras input.
  - image: { modelId, prompt, numImages, aspectRatio OR imageSize (whichever the model takes) }. Inputs: prompt (text, up to 8), images (image, up to 4: the model edits/combines them; needs a model that edits images), character, loras (lora, up to 4; only models with takesLoras (the "FLUX + character LoRA" ones, which also work with no character): fal stacks up to 4 LoRAs in all, the Replicate one 2, a character's own LoRA counted). Output "image".
  - video: { modelId, prompt, duration, resolution, ratio, generateAudio }. Inputs: prompt, start (image: first frame), character. Output "video".
  - talk: { talkModelId, script, voiceModelId, voice }. Inputs: script (text), face (image). Output "video".
  - read: { prompt } (what to write from the image, e.g. "Describe the outfit in one sentence" or "Write a video prompt for this scene"). Claude reads the connected image and writes it, on the person's Claude plan: no charge, no model to pick. Inputs: image (image, exactly 1), prompt (text, up to 8). Output "text"; connect it to an image or video prompt, or another read's prompt. Not to a talk script unless the read has already run (a clip is priced by its script). Not to the prompt of a video that also has a character connected.
  - Connections: { source, target, targetHandle } where targetHandle is one of the input names above.`;

const id = z.string();
const TOOLS = {
  list_models: {
    description: "Lists the models that are set up for one kind of output, with prices and the options each accepts. lipsync = talking clips, tts = voices.",
    shape: { kind: z.enum(["image", "video", "lipsync", "tts"]) },
  },
  list_characters: { description: "Lists your consistent characters (reference photos, optionally a trained LoRA).", shape: {} },
  list_avatars: { description: "Lists your talking avatars (portrait, voice, persona).", shape: {} },
  list_apps: { description: "Lists one-click apps (fixed recipes such as relight or product packshot) with the inputs each needs.", shape: {} },
  search_library: {
    description: "Searches the library (newest first). Returns generations with their asset ids, which can be used as input images or start frames.",
    shape: {
      query: z.string().optional().describe("Words to look for in the prompt"),
      kind: z.enum(["image", "video", "lipsync"]).optional(),
      limit: z.number().int().min(1).max(20).optional(),
    },
  },
  get_generation: { description: "Gets one generation: its status, settings, cost and output assets.", shape: { id } },
  search_loras: {
    description:
      "Searches Civitai or Hugging Face for FLUX.1 dev LoRAs (styles, looks, concepts), most downloaded first, or looks up a pasted link. Returns url, name and triggerWords for a lora node. Adult ones are included and marked nsfw.",
    shape: {
      source: z.enum(["civitai", "huggingface"]).optional(),
      query: z.string().max(100).optional().describe("Words to search for"),
      url: z.string().optional().describe("A Civitai / Hugging Face model link the person gave, instead of a search"),
    },
  },
  quote_image: {
    description:
      "Prices an image job without starting it. Models take either aspectRatio (e.g. Nano Banana) or imageSize (FLUX); see list_models. Returns a quote_id for run_quote.",
    shape: {
      modelId: id,
      prompt: z.string(),
      numImages: z.number().int().min(1).max(4),
      aspectRatio: z.string().optional(),
      imageSize: z.enum(["square_hd", "square", "portrait_4_3", "portrait_16_9", "landscape_4_3", "landscape_16_9"]).optional(),
      characterId: id.optional().describe("Draw this character (reference photos or LoRA)"),
      inputImageAssetIds: z.array(id).max(4).optional().describe("Library image asset ids to edit or combine"),
    },
  },
  quote_video: {
    description:
      "Prices a video job without starting it. Text-to-video, or from a start frame (startAssetId), or of a character (characterId). Returns a quote_id for run_quote.",
    shape: {
      modelId: id,
      prompt: z.string(),
      duration: z.number().int().describe("Seconds; must be one the model supports"),
      resolution: z.string().optional(),
      ratio: z.string().optional().describe("Aspect ratio such as 16:9"),
      generateAudio: z
        .boolean()
        .optional()
        .describe(
          "Sound, for models with supportsAudio: on Animation (Claude) it adds a voice-over and background music. Off by default. When remaking or changing an existing video, keep its setting (get_generation's sound) unless the person asks otherwise.",
        ),
      startAssetId: id.optional(),
      characterId: id.optional(),
    },
  },
  quote_talking_clip: {
    description:
      "Prices a talking clip without starting it: a script spoken by an avatar (or by any face image with a chosen voice), lip-synced. Returns a quote_id for run_quote.",
    shape: {
      talkModelId: id.describe("A lipsync model from list_models"),
      script: z.string().describe("The exact words to be spoken"),
      avatarId: id.optional().describe("Uses the avatar's portrait and voice"),
      imageAssetId: id.optional().describe("Face image, when not using an avatar"),
      voiceModelId: id.optional().describe("A tts model, when not using an avatar"),
      voice: z.string().optional(),
    },
  },
  quote_app: {
    description:
      "Prices a one-click app run without starting it. values maps each input id to a value (image inputs take a library image asset id). Returns a quote_id for run_quote.",
    shape: { slug: z.string(), values: z.record(z.string(), z.string()) },
  },
  list_boards: { description: "Lists your boards (Canvas pipelines): id, name, size and when they were last changed.", shape: {} },
  get_board: {
    description: "Gets one board: its nodes (type and settings), connections, and each node's latest result (status, generation id).",
    shape: { boardId: id },
  },
  create_board: {
    description:
      "Creates a NEW board from nodes and connections, laid out automatically. Free: nothing runs. Checked like the editor checks it (port types, limits, no loops, models that are set up). Returns the board's id.",
    shape: {
      name: z.string().max(80),
      nodes: z
        .array(z.object({ id: z.string().describe("Short id, e.g. img1"), type: z.enum(["text", "image-asset", "character", "lora", "image", "video", "talk", "read"]), data: z.record(z.string(), z.unknown()) }))
        .min(1)
        .max(40),
      edges: z.array(z.object({ source: z.string(), target: z.string(), targetHandle: z.string().describe("The target's input: prompt, images, character, loras, start, script, face or image (read)") })).max(120),
    },
  },
  quote_board: {
    description:
      'Prices running a board without starting it: mode "all", "node" (that node and what feeds it) or "from" (that node and everything after it). Unchanged nodes are reused at no cost. Returns a quote_id for run_quote.',
    shape: { boardId: id, mode: z.enum(["all", "node", "from"]), nodeId: z.string().optional() },
  },
  run_quote: {
    description: "Starts a quoted job. Only allowed after the person has approved that quote in a message sent after it was made. Each quote runs once.",
    shape: { quote_id: id },
  },
};

function json(value: unknown): ToolResult {
  return { content: JSON.stringify(value) };
}
function fail(message: string): ToolResult {
  return { content: message, isError: true };
}

function summarizeModel(m: Awaited<ReturnType<typeof listModels>>[number]) {
  const c = m.capabilities;
  const options = Object.fromEntries(
    Object.entries({
      aspectRatios: c.aspectRatios,
      imageSizes: c.imageSizes,
      maxImages: c.maxImages,
      resolutions: c.resolutions,
      ratios: c.ratios,
      durations: c.durations,
      minDuration: c.minDuration,
      maxDuration: c.maxDuration,
      supportsAudio: c.supportsAudio,
      supportsStartImage: c.supportsStartImage,
      takesCharacter: c.supportsReferences || c.supportsLora || undefined,
      takesLoras: c.supportsLora,
      editsImages: c.supportsReferences,
      requiresLora: c.requiresLora,
      rejectsFaces: c.rejectsFaces,
      voices: c.voices?.map((v) => `${v.id} (${v.label})`),
      maxSeconds: c.maxSeconds,
    }).filter(([, v]) => v !== undefined && v !== null && v !== false),
  );
  return { id: m.id, name: m.name, price: `$${m.pricing.usd} per ${m.pricing.unit}`, ...options };
}

// The real create calls, shared by the dry run (quote) and run_quote.
type Action = (user: User, args: Record<string, unknown>, meta: Record<string, string>) => Promise<string[]>;
const ACTIONS = {
  quote_image: (user, a, meta) => createImageGeneration(user, a, { meta }).then((g) => [g.id]),
  quote_video: (user, a, meta) => createVideoGeneration(user, { generateAudio: false, ...a }, { meta }).then((g) => [g.id]),
  quote_talking_clip: (user, a) => createTalkGeneration(user, a).then((g) => [g.id]),
  quote_app: (user, a) => runApp(user, String(a.slug), a.values).then((r) => r.generations.map((g) => g.id)),
  // Quoted with quoteCanvas (a run also saves results onto the board, which a dry run must not).
  quote_board: (user, a) => runCanvas(user, String(a.boardId), a.scope).then((r) => r.generationIds),
} satisfies Record<string, Action>;
type QuoteTool = keyof typeof ACTIONS;

function clip(text: unknown, n = 120) {
  const s = String(text ?? "");
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

function describe(tool: QuoteTool, a: Record<string, unknown>, parts: QuotePart[]): string {
  const main = parts[parts.length - 1];
  switch (tool) {
    case "quote_image":
      return `${a.numImages} image${a.numImages === 1 ? "" : "s"} with ${main.modelName}: "${clip(a.prompt)}"`;
    case "quote_video":
      return `${a.duration} s video with ${main.modelName}, ${a.generateAudio ? "with sound" : "no sound"}: "${clip(a.prompt)}"`;
    case "quote_talking_clip":
      return `Talking clip with ${main.modelName}: "${clip(a.script)}"`;
    case "quote_app":
      return `App "${a.appName ?? a.slug}" (${parts.length} job${parts.length === 1 ? "" : "s"})`;
    case "quote_board": {
      const what = (a.scope as { mode?: string; nodeId?: string })?.mode === "all" ? "" : ` (${(a.scope as { mode: string }).mode === "node" ? "node" : "from node"} ${(a.scope as { nodeId: string }).nodeId})`;
      const reused = Number(a.reused ?? 0);
      return `Board "${a.boardName}"${what}: ${parts.length} job${parts.length === 1 ? "" : "s"}${reused ? `, ${reused} unchanged node${reused === 1 ? "" : "s"} reused free` : ""}`;
    }
  }
}

async function quote(ctx: Ctx, tool: QuoteTool, input: Record<string, unknown>): Promise<ToolResult> {
  let args = { ...input };
  if (tool === "quote_talking_clip" && typeof args.avatarId === "string") {
    const avatar = await getAvatar(args.avatarId);
    if (!avatar) return fail("Avatar not found");
    args = { ...args, imageAssetId: avatar.portrait.id, voiceModelId: avatar.voiceModelId, voice: avatar.voice };
  }
  if (tool === "quote_app") {
    const app = await getApp(String(args.slug));
    if (!app) return fail("App not found");
    args = { ...args, appName: app.name };
  }
  let parts: QuotePart[];
  if (tool === "quote_board") {
    const board = await getCanvas(ctx.user, String(args.boardId));
    if (!board) return fail("Board not found");
    const scope = args.mode === "all" || !args.mode ? { mode: "all" } : { mode: args.mode, nodeId: args.nodeId };
    const q = await quoteCanvas(ctx.user, board.id, scope);
    if (!q.parts.length) return json({ nothing_to_run: true, reused_nodes: q.reusedNodeIds.length, note: "Nothing has changed since the last run, so nothing new would run (no cost)." });
    parts = q.parts;
    args = { boardId: board.id, boardName: board.name, scope, reused: q.reusedNodeIds.length };
  } else {
    parts = await quoteDryRun(() => ACTIONS[tool](ctx.user, args, {}));
  }
  if (!parts.length) return fail("Nothing to quote");
  const estMicros = parts.reduce((s, p) => s + p.estCostMicros, 0);
  const summary = describe(tool, args, parts);
  const [q] = await db().insert(agentQuotes).values({ sessionId: ctx.sessionId, tool, args, estMicros, summary }).returning();
  return json({
    quote_id: q.id,
    summary,
    jobs: parts.map((p) => ({ kind: p.kind, model: p.modelName, estimate: formatUsd(p.estCostMicros) })),
    estimated_total: formatUsd(estMicros),
    next: "Show this quote and wait for the person to approve it before calling run_quote.",
  });
}

/** The person approves by sending a message (text, not a tool result) after the quote was made. */
async function approvedSince(sessionId: string, since: Date): Promise<boolean> {
  const rows = await db()
    .select({ content: agentMessages.content, createdAt: agentMessages.createdAt })
    .from(agentMessages)
    .where(and(eq(agentMessages.sessionId, sessionId), eq(agentMessages.role, "user")))
    .orderBy(desc(agentMessages.createdAt))
    .limit(20);
  return rows.some((r) => r.createdAt > since && (r.content as { type?: string }[]).some((b) => b.type === "text"));
}

async function runQuote(ctx: Ctx, quoteId: string): Promise<ToolResult> {
  if (!z.string().uuid().safeParse(quoteId).success) return fail("Unknown quote_id");
  const [q] = await db()
    .select()
    .from(agentQuotes)
    .where(and(eq(agentQuotes.id, quoteId), eq(agentQuotes.sessionId, ctx.sessionId)));
  if (!q) return fail("Unknown quote_id (quotes only run in the chat that made them)");
  if (q.usedAt) return fail("This quote has already been run. Make a new quote to run it again.");
  if (Date.now() - q.createdAt.getTime() > QUOTE_TTL_MS) return fail("This quote has expired. Make a new quote and ask again.");
  if (!(await approvedSince(ctx.sessionId, q.createdAt))) {
    return fail("Not approved: the person hasn't replied since this quote was made. Show the quote and wait for their approval.");
  }
  // Claim the quote first so it can't run twice, even if two requests race.
  const claimed = await db()
    .update(agentQuotes)
    .set({ usedAt: new Date() })
    .where(and(eq(agentQuotes.id, q.id), isNull(agentQuotes.usedAt)))
    .returning({ id: agentQuotes.id });
  if (!claimed.length) return fail("This quote has already been run.");
  let ids: string[];
  try {
    ids = await ACTIONS[q.tool as QuoteTool](ctx.user, q.args, { agentSessionId: ctx.sessionId });
  } catch (e) {
    await db().update(agentQuotes).set({ usedAt: null }).where(eq(agentQuotes.id, q.id));
    throw e;
  }
  await db().update(agentQuotes).set({ generationIds: ids }).where(eq(agentQuotes.id, q.id));
  return json({ started: true, summary: q.summary, generation_ids: ids, estimated_total: formatUsd(q.estMicros) });
}

export async function runTool(ctx: Ctx, name: string, input: Record<string, unknown>): Promise<ToolResult> {
  try {
    switch (name) {
      case "list_models": {
        const kind = z.enum(["image", "video", "lipsync", "tts"]).safeParse(input.kind);
        if (!kind.success) return fail("kind must be image, video, lipsync or tts");
        return json((await listModels(kind.data)).map(summarizeModel));
      }
      case "list_characters":
        return json(
          (await listCharacters()).map((c) => ({
            id: c.id,
            name: c.name,
            description: c.description,
            photos: c.photoCount,
            hasLora: c.hasLora,
            // Seedance (rejectsFaces) can use a character only when it has authorized BytePlus assets.
            usableWithSeedance: c.seedanceAssets > 0,
          })),
        );
      case "list_avatars":
        return json(
          (await listAvatars()).map((a) => ({
            id: a.id,
            name: a.name,
            bio: a.bio,
            tone: a.tone,
            voice: `${a.voiceLabel} (${a.voiceModelName})`,
            portraitAssetId: a.portrait.id,
          })),
        );
      case "list_apps": {
        const apps = await listApps();
        return json(
          await Promise.all(
            apps.map(async (app) => {
              const plan = await planApp(app);
              return {
                slug: app.slug,
                name: app.name,
                description: app.description,
                available: plan.every((p) => p.model),
                estimate: formatUsd(plan.reduce((s, p) => s + p.estMicros, 0)),
                inputs: app.inputs.map((i) => ({
                  id: i.id,
                  type: i.type,
                  label: i.label,
                  ...(i.type === "choice" ? { options: i.options.map((o) => o.value) } : {}),
                })),
              };
            }),
          ),
        );
      }
      case "search_library": {
        const kind = z.enum(["image", "video", "lipsync"]).optional().safeParse(input.kind ?? undefined);
        const limit = Math.min(Math.max(Number(input.limit) || 10, 1), 20);
        const words = String(input.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
        const rows = await listGenerations({
          kind: kind.success ? kind.data : undefined,
          limit: words.length ? 200 : limit,
        });
        const hits = rows.filter((g) => words.every((w) => g.prompt.toLowerCase().includes(w))).slice(0, limit);
        return json(
          hits.map((g) => ({
            id: g.id,
            kind: g.kind,
            status: g.status,
            model: g.modelName,
            prompt: g.prompt,
            by: g.userEmail,
            createdAt: g.createdAt,
            assets: g.assets.map((a) => ({ assetId: a.id, type: a.type, contentType: a.contentType, width: a.width, height: a.height })),
          })),
        );
      }
      case "search_loras": {
        await refreshSecrets();
        const slim = (h: LoraHit) => ({ name: h.name, url: h.url, triggerWords: h.triggerWords, page: h.pageUrl, downloads: h.downloads, nsfw: h.nsfw || undefined });
        if (typeof input.url === "string" && input.url) return json(slim(await lookupLoraLink(input.url)));
        const page = await searchLoras(input.source === "huggingface" ? "huggingface" : "civitai", String(input.query ?? ""), null, 10);
        return json(page.items.map(slim));
      }
      case "get_generation": {
        const g = await getGenerationView(String(input.id ?? ""));
        // Someone else's private item stays hidden from their teammates' Assistant too.
        if (!g || (g.privateTo && g.privateTo !== ctx.user.id)) return fail("Generation not found");
        return json({
          id: g.id,
          kind: g.kind,
          status: g.status,
          model: g.modelName,
          prompt: g.prompt,
          ...(g.kind === "video" ? { sound: g.inputs.generateAudio === true } : {}),
          error: g.error,
          estimate: formatUsd(g.estCostMicros),
          cost: g.costMicros === null ? null : formatUsd(g.costMicros),
          assets: g.assets.map((a) => ({ assetId: a.id, type: a.type, contentType: a.contentType })),
        });
      }
      case "list_boards":
        return json(
          (await listCanvases(ctx.user)).map((b) => ({ id: b.id, name: b.name, nodes: b.graph.nodes.length, edited: b.updatedAt.toISOString(), link: `/canvas/${b.id}` })),
        );
      case "get_board": {
        const b = await getCanvas(ctx.user, String(input.boardId ?? ""));
        if (!b) return fail("Board not found");
        const g = b.graph as SavedGraph;
        const results = await resultViews(b.results);
        return json({
          id: b.id,
          name: b.name,
          link: `/canvas/${b.id}`,
          nodes: g.nodes.map((n) => ({
            id: n.id,
            type: n.type,
            data: n.data,
            result: results[n.id] ? { status: results[n.id].status, generationId: results[n.id].id, error: results[n.id].error } : null,
          })),
          edges: g.edges.map((e) => ({ source: e.source, target: e.target, targetHandle: e.targetHandle })),
        });
      }
      case "create_board": {
        const b = await createBoardFromNodes(ctx.user, input);
        return json({ board_id: b.id, name: b.name, link: `/canvas/${b.id}`, next: "Link the board and offer to quote it (quote_board)." });
      }
      case "quote_image":
      case "quote_video":
      case "quote_talking_clip":
      case "quote_app":
      case "quote_board":
        return await quote(ctx, name, input);
      case "run_quote":
        return await runQuote(ctx, String(input.quote_id ?? ""));
      default:
        return fail(`Unknown tool ${name}`);
    }
  } catch (e) {
    // Input problems go back to Claude so it can fix the call; anything else is a server fault.
    if (e instanceof InputError) return fail(e.message);
    console.error(`agent tool ${name} failed`, e);
    return fail("That failed on the server. Tell the person and don't retry.");
  }
}

// ---------- Sessions ----------

export type AgentMessageView = { id: string; role: "user" | "assistant"; content: unknown[]; createdAt: string };
export type AgentQuoteView = {
  id: string;
  summary: string;
  estMicros: number;
  createdAt: string;
  usedAt: string | null;
  expired: boolean;
  generationIds: string[] | null;
};
export type AgentSessionView = { id: string; title: string; messages: AgentMessageView[]; quotes: AgentQuoteView[] };

export async function listSessions(user: User) {
  const rows = await db()
    .select({ id: agentSessions.id, title: agentSessions.title, updatedAt: agentSessions.updatedAt })
    .from(agentSessions)
    .where(eq(agentSessions.userId, user.id))
    .orderBy(desc(agentSessions.updatedAt))
    .limit(30);
  return rows.map((r) => ({ ...r, updatedAt: r.updatedAt.toISOString() }));
}

export async function createSession(user: User) {
  const [s] = await db().insert(agentSessions).values({ userId: user.id }).returning();
  return s;
}

/** A person's own chat (chats are private to whoever started them). */
async function ownSession(user: User, id: string) {
  if (!z.string().uuid().safeParse(id).success) return null;
  const [s] = await db()
    .select()
    .from(agentSessions)
    .where(and(eq(agentSessions.id, id), eq(agentSessions.userId, user.id)));
  return s ?? null;
}

export async function getSession(user: User, id: string): Promise<AgentSessionView | null> {
  const s = await ownSession(user, id);
  if (!s) return null;
  const [messages, quotes] = await Promise.all([
    db().select().from(agentMessages).where(eq(agentMessages.sessionId, id)).orderBy(asc(agentMessages.createdAt)),
    db().select().from(agentQuotes).where(eq(agentQuotes.sessionId, id)).orderBy(asc(agentQuotes.createdAt)),
  ]);
  return {
    id: s.id,
    title: s.title,
    messages: messages.map((m) => ({ id: m.id, role: m.role, content: m.content, createdAt: m.createdAt.toISOString() })),
    quotes: quotes.map((q) => ({
      id: q.id,
      summary: q.summary,
      estMicros: q.estMicros,
      createdAt: q.createdAt.toISOString(),
      usedAt: q.usedAt?.toISOString() ?? null,
      expired: !q.usedAt && Date.now() - q.createdAt.getTime() > QUOTE_TTL_MS,
      generationIds: q.generationIds,
    })),
  };
}

async function saveMessage(sessionId: string, role: "user" | "assistant", content: unknown[], costMicros?: number): Promise<AgentMessageView> {
  const [m] = await db().insert(agentMessages).values({ sessionId, role, content, costMicros }).returning();
  await db().update(agentSessions).set({ updatedAt: new Date() }).where(eq(agentSessions.id, sessionId));
  return { id: m.id, role: m.role, content: m.content, createdAt: m.createdAt.toISOString() };
}

/** What a turn reports while it runs, so the chat can show the reply as it's written. */
export type AgentEvent =
  | { type: "message"; message: AgentMessageView } // a saved message (yours, Claude's, or tool results)
  | { type: "delta"; text: string } // reply text as it's written
  | { type: "tool"; name: string }; // Claude started using a tool

// One turn at a time per chat.
const busy = new Set<string>();

const PREFIX = `mcp__${SERVER}__`;

/** The blocks of an SDK message worth keeping for display, with our tool names unprefixed. */
function displayBlocks(m: SDKMessage): { role: "user" | "assistant"; content: unknown[] } | null {
  if (m.type === "assistant") {
    const content = m.message.content.map((b) => (b.type === "tool_use" && b.name.startsWith(PREFIX) ? { ...b, name: b.name.slice(PREFIX.length) } : b));
    return content.length ? { role: "assistant", content } : null;
  }
  if (m.type === "user" && Array.isArray(m.message.content)) {
    // Only tool results: they never contain a text block, so they can't count as approval.
    const results = m.message.content.filter((b) => b.type === "tool_result");
    return results.length ? { role: "user", content: results } : null;
  }
  return null;
}

/**
 * One turn: saves your message, then runs Claude (through Claude Code) with this app's tools
 * until it answers. The conversation continues the chat's Claude Code session.
 */
export async function runTurn(user: User, sessionId: string, text: string, onEvent: (e: AgentEvent) => void = () => {}) {
  const message = text.trim();
  if (!message) throw new InputError("Write a message");
  if (message.length > MAX_MESSAGE_CHARS) throw new InputError(`Keep messages under ${MAX_MESSAGE_CHARS} characters`);
  const session = await ownSession(user, sessionId);
  if (!session) throw new InputError("Chat not found");
  if (busy.has(sessionId)) throw new InputError("The assistant is still answering the last message");
  busy.add(sessionId);

  const ctx: Ctx = { user, sessionId };
  const server = createSdkMcpServer({
    name: SERVER,
    version: "1.0.0",
    tools: Object.entries(TOOLS).map(([name, def]) =>
      tool(name, def.description, def.shape, async (args) => {
        const out = await runTool(ctx, name, args as Record<string, unknown>);
        return { content: [{ type: "text" as const, text: out.content }], isError: out.isError };
      }),
    ),
  });

  try {
    onEvent({ type: "message", message: await saveMessage(sessionId, "user", [{ type: "text", text: message }]) });
    if (session.title === "New chat") {
      await db().update(agentSessions).set({ title: clip(message, 57) }).where(eq(agentSessions.id, sessionId));
    }
    // Messages are saved as they arrive, so a turn that fails part-way still shows what happened.
    const result = await runClaude({
      prompt: message,
      systemPrompt: SYSTEM,
      server: { name: SERVER, config: server, toolNames: Object.keys(TOOLS) },
      resume: session.cliSessionId,
      maxTurns: MAX_STEPS,
      effort: "medium",
      onTextDelta: (t) => onEvent({ type: "delta", text: t }),
      onToolStart: (name) => onEvent({ type: "tool", name }),
      onMessage: async (m) => {
        const shown = displayBlocks(m);
        if (shown) onEvent({ type: "message", message: await saveMessage(sessionId, shown.role, shown.content) });
        if (!session.cliSessionId && "session_id" in m && typeof m.session_id === "string") {
          session.cliSessionId = m.session_id;
          await db().update(agentSessions).set({ cliSessionId: m.session_id }).where(eq(agentSessions.id, sessionId));
        }
      },
    });
    if (result.stoppedEarly) {
      onEvent({
        type: "message",
        message: await saveMessage(sessionId, "assistant", [{ type: "text", text: "I've hit my step limit for this message. Send another message to continue." }]),
      });
    }
  } finally {
    busy.delete(sessionId);
  }
}

/** Deletes one of a person's own chats, with its messages and quotes. Refused while it's answering. */
export async function deleteSession(user: User, id: string): Promise<void> {
  const s = await ownSession(user, id);
  if (!s) throw new InputError("Chat not found");
  if (busy.has(id)) throw new InputError("The assistant is still answering in this chat");
  await db().delete(agentSessions).where(eq(agentSessions.id, id)); // cascades messages and quotes
}
