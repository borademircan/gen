import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { query, type McpSdkServerConfigWithInstance, type SDKMessage, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { claudeQuality } from "@/lib/claude-quality";
import { effortFor, type ClaudeQuality } from "@/lib/claude-quality-shared";
import { InputError } from "@/lib/generations";
import { refreshSecrets, secret } from "@/lib/secrets";

// Claude runs through Claude Code (the Agent SDK starts the unmodified `claude` binary), signed in
// with your own Claude plan: no API key and no per-token charges. This is a single-person app, so
// every request is your own ordinary use. Sign-in happens in Claude Code itself (`claude` → /login,
// or CLAUDE_CODE_OAUTH_TOKEN from `claude setup-token` on a server); this app never sees it.
//
// Claude Code is locked down here: no built-in tools (files, shell; web search and fetch only when a
// caller asks, as the assistant does), none of your Claude Code settings, hooks, plugins, skills or
// MCP servers. Otherwise it can only use the tools this app passes in.

export const CLAUDE_MODEL = "claude-opus-5-5";

/** Claude Code keeps its sessions per working folder; resuming needs the same folder. */
const WORK_DIR = path.join(homedir(), ".gen", "claude");

async function cliEnv(oauthToken?: string): Promise<Record<string, string | undefined>> {
  // Without an API key in its environment, Claude Code uses your plan's sign-in.
  const env: Record<string, string | undefined> = { ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: "gen/1.0" };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  // A token from `claude setup-token` saved on the Keys page (or in the setup wizard) wins over .env.
  await refreshSecrets();
  const signIn = oauthToken ?? secret("CLAUDE_CODE_OAUTH_TOKEN");
  if (signIn) env.CLAUDE_CODE_OAUTH_TOKEN = signIn;
  return env;
}

const ERRORS: Partial<Record<string, string>> = {
  authentication_failed: "Claude Code isn't signed in on this machine. Run `claude` in a terminal and sign in (/login), then try again.",
  oauth_org_not_allowed: "This Claude account can't be used with Claude Code. Check your plan.",
  account_on_hold: "Your Claude account is on hold.",
  billing_error: "Your Claude plan can't be used right now (billing). Check your account.",
  rate_limit: "You've reached your Claude plan's usage limit for now. Try again later.",
  overloaded: "Claude is overloaded right now. Try again in a minute.",
  model_not_found: `Your Claude plan doesn't include ${CLAUDE_MODEL}.`,
};
const NOT_STARTED = "Claude Code couldn't be started on this machine.";

/** Errors that trying again won't fix (sign-in, plan, billing, usage limit, missing Claude Code). */
export function isFinalError(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  return e.message === NOT_STARTED || Object.entries(ERRORS).some(([k, v]) => k !== "overloaded" && v === e.message);
}

export type ClaudeRun = {
  prompt: string;
  /** Images sent before the prompt (PNG, JPEG, GIF or WebP). */
  images?: { data: Buffer; contentType: string }[];
  systemPrompt: string;
  /** Tools this app provides (an in-process MCP server); its tools are the only ones allowed. */
  server?: { name: string; config: McpSdkServerConfigWithInstance; toolNames: string[] };
  /** Claude Code's own tools to allow as well; only the read-only web ones. */
  builtinTools?: ("WebSearch" | "WebFetch")[];
  /** Continue an earlier Claude Code session. */
  resume?: string | null;
  maxTurns: number;
  /** The effort for Fast; Best (the setting, or `quality`) runs at high. */
  effort: "low" | "medium" | "high";
  /** Fast or Best for this call; the saved setting when left out (lib/claude-quality). */
  quality?: ClaudeQuality;
  /** False: answer straight away, without thinking first (for Fast; Best always thinks). */
  thinking?: false;
  /** Each top-level assistant message and tool-result message, in order. */
  onMessage?: (m: SDKMessage) => Promise<void>;
  /** Text as Claude writes it (turns on partial-message streaming). */
  onTextDelta?: (text: string) => void;
  /** Claude's thinking as it thinks, before it writes (when the model shares it). */
  onThinkingDelta?: (text: string) => void;
  /** Claude has started a call to one of the app's tools (name without the mcp__ prefix). */
  onToolStart?: (name: string) => void;
  /** Try this sign-in token instead of the saved one (the setup wizard tests a token before saving it). */
  oauthToken?: string;
  /** Stops the run (the person pressed Stop). What was said so far is returned, with `stopped`. */
  signal?: AbortSignal;
  /** Gets the run's token usage when it ends (also on its result as `usage`). */
  onUsage?: (u: ClaudeUsage) => void;
};

/** Tokens a run used (input counts what wasn't read from the prompt cache), and what it would cost at API prices. */
export type ClaudeUsage = { input: number; cacheRead: number; cacheWrite: number; output: number; costUsd: number };
export const addUsage = (a: ClaudeUsage, b: ClaudeUsage): ClaudeUsage => ({ input: a.input + b.input, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite, output: a.output + b.output, costUsd: a.costUsd + b.costUsd });
export const noUsage = (): ClaudeUsage => ({ input: 0, cacheRead: 0, cacheWrite: 0, output: 0, costUsd: 0 });

export async function runClaude(
  run: ClaudeRun,
): Promise<{ text: string; sessionId: string | null; stoppedEarly: boolean; stopped: boolean; usage?: ClaudeUsage }> {
  const abortController = new AbortController();
  run.signal?.addEventListener("abort", () => abortController.abort(), { once: true });
  mkdirSync(WORK_DIR, { recursive: true });
  const builtin = run.builtinTools ?? [];
  const allowed = [...(run.server ? run.server.toolNames.map((t) => `mcp__${run.server!.name}__${t}`) : []), ...builtin];
  let sessionId: string | null = null;
  let text = "";
  let stoppedEarly = false;
  let failure: string | null = null;
  let usage: ClaudeUsage | undefined;

  try {
    for await (const m of query({
      prompt: run.images?.length ? withImages(run.prompt, run.images) : run.prompt,
      options: {
        model: CLAUDE_MODEL,
        systemPrompt: run.systemPrompt,
        ...(await (async () => {
          const quality = run.quality ?? (await claudeQuality());
          return { effort: effortFor(quality, run.effort), ...(run.thinking === false && quality === "fast" ? { thinking: { type: "disabled" as const } } : {}) };
        })()),
        maxTurns: run.maxTurns,
        cwd: WORK_DIR,
        env: await cliEnv(run.oauthToken),
        tools: builtin, // no built-in tools beyond the read-only web ones a caller asks for
        allowedTools: allowed,
        permissionMode: "dontAsk", // anything not allowed above is denied, never prompted
        settingSources: [], // ignore ~/.claude settings, CLAUDE.md, hooks
        strictMcpConfig: true, // ignore your own MCP servers
        skills: [],
        plugins: [],
        mcpServers: run.server ? { [run.server.name]: run.server.config } : {},
        includePartialMessages: Boolean(run.onTextDelta || run.onToolStart || run.onThinkingDelta),
        ...(run.resume ? { resume: run.resume } : {}),
        abortController,
      },
    })) {
      if ("session_id" in m && typeof m.session_id === "string") sessionId = m.session_id;
      if (m.type === "assistant" && m.error && ERRORS[m.error]) failure = ERRORS[m.error]!;
      if (m.type === "stream_event" && !m.parent_tool_use_id) {
        const ev = m.event;
        if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") run.onTextDelta?.(ev.delta.text);
        if (ev.type === "content_block_delta" && ev.delta.type === "thinking_delta") run.onThinkingDelta?.(ev.delta.thinking);
        if (ev.type === "content_block_start" && ev.content_block.type === "tool_use") {
          run.onToolStart?.(ev.content_block.name.replace(/^mcp__[^_]+__/, ""));
        }
      }
      if ((m.type === "assistant" || m.type === "user") && !m.parent_tool_use_id) await run.onMessage?.(m);
      if (m.type === "result") {
        const u = m.usage as { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number } | undefined;
        usage = { input: u?.input_tokens ?? 0, cacheRead: u?.cache_read_input_tokens ?? 0, cacheWrite: u?.cache_creation_input_tokens ?? 0, output: u?.output_tokens ?? 0, costUsd: m.total_cost_usd ?? 0 };
        run.onUsage?.(usage);
        if (m.subtype === "success") text = m.result;
        else if (m.subtype === "error_max_turns") stoppedEarly = true;
        else failure ??= `Claude Code stopped: ${m.errors?.join("; ") || m.subtype}`;
      }
    }
  } catch (e) {
    // Stopped on purpose: the session can still be resumed (Claude Code keeps it).
    if (abortController.signal.aborted) return { text: text.trim(), sessionId, stoppedEarly, stopped: true };
    // Reaching maxTurns ends the run with an error after its result; the caller handles it as stoppedEarly.
    if (stoppedEarly && !failure) return { text: text.trim(), sessionId, stoppedEarly, stopped: false };
    if (failure) throw new InputError(failure);
    const msg = e instanceof Error ? e.message : String(e);
    if (/ENOENT|spawn/i.test(msg)) throw new InputError(NOT_STARTED);
    throw e;
  }
  if (failure) throw new InputError(failure);
  return { text: text.trim(), sessionId, stoppedEarly, stopped: abortController.signal.aborted, usage };
}

type ImageType = "image/png" | "image/jpeg" | "image/gif" | "image/webp";
const IMAGE_TYPES: ImageType[] = ["image/png", "image/jpeg", "image/gif", "image/webp"];
/** Claude takes images up to 5 MB each (as sent, base64). */
const MAX_IMAGE_BASE64 = 5 * 1024 * 1024;

/** One user message: the images, then the prompt. */
async function* withImages(prompt: string, images: NonNullable<ClaudeRun["images"]>): AsyncGenerator<SDKUserMessage> {
  const blocks = images.map((img) => {
    const type = img.contentType.split(";")[0].trim() as ImageType;
    if (!IMAGE_TYPES.includes(type)) throw new InputError("Claude can read PNG, JPEG, GIF or WebP images");
    const data = img.data.toString("base64");
    if (data.length > MAX_IMAGE_BASE64) throw new InputError("That image is too large for Claude to read (about 3.7 MB at most)");
    return { type: "image" as const, source: { type: "base64" as const, media_type: type, data } };
  });
  yield { type: "user", message: { role: "user", content: [...blocks, { type: "text", text: prompt }] }, parent_tool_use_id: null };
}

/** A one-line Claude call with no tools: does Claude Code work here, and if not, why. */
export async function testClaude(oauthToken?: string): Promise<{ ok: boolean; message: string }> {
  try {
    const r = await runClaude({
      prompt: "Reply with the single word OK.",
      systemPrompt: "You are checking a connection. Reply with the single word OK and nothing else.",
      maxTurns: 1,
      effort: "low",
      quality: "fast", // a connection check: never worth thinking longer
      oauthToken,
    });
    return { ok: true, message: `Claude answered (${CLAUDE_MODEL}): ${r.text.slice(0, 40) || "(empty reply)"}` };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // With a pasted sign-in value, "not signed in" means that value was refused, not that /login is needed.
    if (oauthToken && message === ERRORS.authentication_failed) {
      return { ok: false, message: "Claude refused it. Run `claude setup-token` again and paste the new value it prints." };
    }
    return { ok: false, message };
  }
}
