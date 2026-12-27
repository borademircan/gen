"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { AgentEvent, AgentMessageView, AgentQuoteView, AgentSessionView } from "@/lib/agent";
import type { AssetView } from "@/lib/generations";
import { formatUsd } from "@/lib/pricing";
import { Badge, Button, Icon, Notice, Spinner, cn } from "@/components/ui";
import { ChatMarkdown } from "./chat-markdown";
import { CANVAS_CHANGED } from "./canvas/canvas-events";
import { STUDIO_CHANGED } from "./studio/studio-events";
import { DESIGN_CHANGED } from "./designs/design-events";
import { OPEN_CHAT } from "@/lib/notifications-shared";

/** The chat open on Home and the other pages without chats of their own. */
const SHARED_CHAT_KEY = "gen-shared-chat";
function saveShared(id: string | null) {
  if (id) window.localStorage.setItem(SHARED_CHAT_KEY, id);
  else window.localStorage.removeItem(SHARED_CHAT_KEY);
}

type SessionItem = { id: string; title: string; updatedAt: string };
/** A finished job's results, as shown in the message that woke the assistant. */
type JobBlock = { generationId: string; kind: string; status: string; error: string | null; items: { n: number; assetId: string; type: string; url: string }[] };
type AnyBlock = { jobs?: JobBlock[]; type: string; text?: string; name?: string; input?: unknown; content?: unknown; is_error?: boolean; tool_use_id?: string; assetId?: string; media?: "image" | "audio"; url?: string };

const TOOL_LABELS: Record<string, string> = {
  list_models: "Checked the models",
  get_analytics: "Read the analytics",
  list_characters: "Looked up characters",
  list_avatars: "Looked up avatars",
  list_apps: "Looked up apps",
  search_library: "Searched the library",
  show_in_gallery: "Showed it in the gallery",
  get_generation: "Checked a generation",
  search_loras: "Searched LoRAs",
  quote_image: "Priced an image job",
  quote_video: "Priced a video job",
  quote_talking_clip: "Priced a talking clip",
  quote_app: "Priced an app run",
  quote_board: "Priced a board run",
  list_boards: "Looked up boards",
  get_board: "Read a board",
  create_board: "Built a board",
  update_board: "Changed a board",
  edit_studio_project: "Made the studio changes",
  run_quote: "Started a job",
  run_quotes: "Started the approved jobs",
  skill_checkpoint: "Stopped for you",
  list_skills: "Looked up skills",
  create_skill: "Saved a skill",
  update_skill: "Changed a skill",
  ask_question: "Asked you",
  wait_for_jobs: "Waiting for the jobs",
  open_page: "Opened a page",
  WebSearch: "Searched the web",
  WebFetch: "Read a web page",
};

/** Shown while a tool is running. */
const ACTIVE_LABELS: Record<string, string> = {
  list_models: "Checking the models",
  list_characters: "Looking up characters",
  list_avatars: "Looking up avatars",
  list_apps: "Looking up apps",
  search_library: "Searching the library",
  show_in_gallery: "Filtering the gallery",
  get_generation: "Checking a generation",
  search_loras: "Searching LoRAs",
  quote_image: "Pricing an image job",
  quote_video: "Pricing a video job",
  quote_talking_clip: "Pricing a talking clip",
  quote_app: "Pricing an app run",
  quote_board: "Pricing the board",
  list_boards: "Looking up boards",
  get_board: "Reading the board",
  create_board: "Building a board",
  update_board: "Changing the board",
  run_quote: "Starting the job",
  run_quotes: "Starting the jobs",
  skill_checkpoint: "Stopping for you",
  list_skills: "Looking up skills",
  create_skill: "Saving the skill",
  update_skill: "Changing the skill",
  ask_question: "Asking you",
  wait_for_jobs: "Setting up the wait",
  open_page: "Opening the page",
  WebSearch: "Searching the web",
  WebFetch: "Reading a web page",
  list_studio_projects: "Looking up Studio projects",
  get_studio_project: "Reading the Studio project",
  search_stock: "Searching stock on Pexels",
  add_stock_to_studio: "Adding it to the project",
  create_studio_project: "Creating a Studio project",
  add_studio_scene: "Adding a scene",
  update_studio_scene: "Changing a scene",
  edit_studio_project: "Making the studio changes",
  list_library_audio: "Looking up audio",
  add_studio_sound: "Adding a sound",
  search_sound_effects: "Searching sound effects",
  add_studio_effect: "Adding a sound effect",
  set_studio_track: "Changing the sound tracks",
  add_studio_overlay: "Writing an overlay",
  change_studio_overlay: "Changing an overlay",
  quote_studio_clip: "Pricing a scene clip",
  quote_studio_voice: "Pricing a voice-over line",
  quote_studio_music: "Pricing the music",
  render_studio_project: "Starting the render",
  render_studio_carousel: "Rendering the scenes as clips",
  list_designs: "Looking up designs",
  get_design: "Reading the design",
  create_design: "Making the design",
  update_design: "Changing the design",
  add_design_layers: "Adding layers",
  change_design_layer: "Changing a layer",
  add_design_pages: "Adding pages",
  change_design_page: "Changing a page",
  export_design: "Exporting the design",
  screenshot_web_page: "Taking a screenshot of the page",
  use_web_page: "Trying out the page",
  list_ab_tests: "Looking at your A/B tests",
  get_ab_test: "Reading the A/B test",
  create_ab_test: "Making the A/B test",
  enter_ab_result: "Typing in the numbers",
  design_with_agents: "Starting a team of agents on the design",
  studio_with_agents: "Starting a team of agents on the video",
  screenshot_url: "Opening the site and taking a screenshot",
};
/** Tools that change a design; the open editor reloads it after the turn. */
const DESIGN_EDITS = new Set(["update_design", "add_design_layers", "change_design_layer", "add_design_pages", "change_design_page"]);
/** Tools that change a Studio project; the open editor reloads it after the turn. */
/** Tools that may change a Studio project: every Studio tool that isn't a lookup, and starting jobs (clips, voice, music). */
const editsStudio = (name: string) => (/studio/.test(name) && !/^(list_|get_)/.test(name)) || name === "run_quote" || name === "run_quotes" || name === "edit_animation";

/** Tells open editors (Studio, a board, a design) to load what the assistant changed. */
function announceEdits(studio: boolean, board: boolean, design: boolean) {
  if (studio) window.dispatchEvent(new Event(STUDIO_CHANGED));
  if (board) window.dispatchEvent(new Event(CANVAS_CHANGED));
  if (design) window.dispatchEvent(new Event(DESIGN_CHANGED));
}

function resultText(b: AnyBlock): string {
  if (typeof b.content === "string") return b.content;
  if (Array.isArray(b.content)) {
    // With a picture, the JSON is one part and a note about the image another: read the JSON.
    const parts = (b.content as AnyBlock[]).map((c) => c.text ?? "");
    return parts.find((t) => t.trimStart().startsWith("{")) ?? parts.join("");
  }
  return "";
}

function parse(text: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** Tools that only look things up, price or ask: everything else may change what a page shows. */
const READ_ONLY = /^(list_|get_|search_|quote_)|^(ask_question|skill_checkpoint|show_in_gallery|open_page|WebSearch|WebFetch)$/;

/** Home has a chat of its own, so going there (or from there) waits until the reply ends. */
const isHome = (path: string) => path === "/" || path.startsWith("/?");

/** What open_page asked for, if this message carries its result: a page to open, or a reload. */
function pageRequest(m: AgentMessageView): { open?: string; reload?: boolean } | null {
  if (m.role !== "user") return null;
  for (const b of m.content as AnyBlock[]) {
    if (b.type !== "tool_result" || b.is_error) continue;
    const d = parse(resultText(b));
    if (typeof d?.open === "string" && d.open.startsWith("/") && !d.open.startsWith("//")) return { open: d.open };
    if (d?.reload === true) return { reload: true };
  }
  return null;
}

/** Where show_in_gallery asked the gallery to go, if this message carries its result. */
function galleryTarget(m: AgentMessageView): string | null {
  if (m.role !== "user") return null;
  for (const b of m.content as AnyBlock[]) {
    if (b.type !== "tool_result" || b.is_error) continue;
    const g = parse(resultText(b))?.gallery;
    if (typeof g === "string" && (g === "/" || g.startsWith("/?"))) return g;
  }
  return null;
}

/** An approval's message names its quotes (that's how the server checks it); the chat says it in words. */
function shownText(text: string): string {
  const ids = /^Yes, run quotes? [\da-f-]{36}/.test(text) ? (text.match(/[\da-f-]{36}/g) ?? []) : [];
  return ids.length > 1 ? `Approved all ${ids.length}` : ids.length ? "Approved" : text;
}

/** A quote where it was made in the chat. While it waits, its buttons are in PendingQuotes, under the chat. */
function QuoteCard({ q }: { q: AgentQuoteView }) {
  const del = q.kind === "delete";
  return (
    <div className={cn("space-y-3 rounded-card border p-4 text-body shadow-card", del ? "border-danger/25 bg-danger-soft" : "border-warning/25 bg-warning-soft")}>
      <div className="flex gap-3">
        <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-full", del ? "bg-danger/15 text-danger" : "bg-warning/15 text-warning")}>
          <Icon name={del ? "trash" : "spend"} className="size-4" />
        </span>
        <div className="min-w-0 space-y-1">
          <p className="text-ink">{q.summary}</p>
          {q.kind === "job" && <p className="font-mono text-caption tabular-nums text-ink-muted">Estimated {formatUsd(q.estMicros)}</p>}
        </div>
      </div>
      {q.usedAt && del ? (
        <Badge tone="neutral">Deleted</Badge>
      ) : q.expired && del ? (
        <p className="text-caption text-ink-faint">Expired. Ask again to delete it.</p>
      ) : q.usedAt ? (
        <div className="space-y-1.5 text-caption text-success">
          <Badge tone="success" dot>
            Started
          </Badge>
          {q.generationIds?.map((id) => (
            <Link key={id} href={`/library/${id}`} className="flex w-fit items-center gap-1 font-medium underline-offset-2 hover:underline">
              Open in library
              <Icon name="right" className="size-3.5" />
            </Link>
          ))}
        </div>
      ) : q.expired ? (
        <p className="text-caption text-ink-faint">Expired. Ask for a new quote.</p>
      ) : (
        <p className="text-caption text-ink-muted">Waiting for you, at the bottom of the chat.</p>
      )}
    </div>
  );
}

/** Quotes waiting for an answer, always in view between the chat and its box: approve one, or every job at once. */
export function PendingQuotes({ a }: { a: AssistantState }) {
  const waiting = (a.session?.quotes ?? []).filter((q) => !q.usedAt && !q.expired);
  if (!waiting.length) return null;
  // Jobs and deletes each get their own "all" button, so one press never mixes paying and deleting.
  const jobs = waiting.filter((q) => q.kind === "job");
  const deletes = waiting.filter((q) => q.kind === "delete");
  return (
    <section aria-label="Waiting for your approval" className="mb-2 flex max-h-[60%] min-h-0 shrink-0 flex-col gap-1.5">
      <ul className="min-h-0 space-y-1.5 overflow-y-auto [scrollbar-width:thin]">
        {waiting.map((q) => {
          const del = q.kind === "delete";
          return (
            <li key={q.id} className={cn("space-y-2 rounded-card border p-2.5 text-caption", del ? "border-danger/25 bg-danger-soft" : "border-warning/25 bg-warning-soft")}>
              <div className="flex items-start gap-2">
                <p className="line-clamp-2 min-w-0 flex-1 text-ink" title={q.summary}>
                  {q.summary}
                </p>
                <button
                  type="button"
                  aria-label={`Don't run this: ${q.summary}`}
                  title="Don't run this"
                  disabled={a.busy}
                  onClick={() => void a.dismiss(q.id)}
                  className="flex size-5 shrink-0 items-center justify-center rounded-chip text-ink-muted enabled:hover:bg-surface-3 enabled:hover:text-ink disabled:opacity-50"
                >
                  <Icon name="x" className="size-3" />
                </button>
              </div>
              {del ? (
                <Button variant="danger" size="sm" icon="trash" onClick={() => a.approve([q])} disabled={a.busy} className={deletes.length > 1 ? undefined : "bg-danger! text-canvas!"}>
                  Delete for good
                </Button>
              ) : (
                <Button variant={jobs.length > 1 ? "outline" : "flare"} size="sm" icon="play" onClick={() => a.approve([q])} disabled={a.busy}>
                  Approve and run ({formatUsd(q.estMicros)})
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {jobs.length > 1 && (
        <Button variant="flare" size="sm" icon="play" onClick={() => a.approve(jobs)} disabled={a.busy} className="w-full shrink-0">
          Approve all {jobs.length} ({formatUsd(jobs.reduce((s, q) => s + q.estMicros, 0))})
        </Button>
      )}
      {deletes.length > 1 && (
        <Button variant="danger" size="sm" icon="trash" onClick={() => a.approve(deletes)} disabled={a.busy} className="w-full shrink-0 bg-danger! text-canvas!">
          Delete all {deletes.length} for good
        </Button>
      )}
    </section>
  );
}

/** What finished jobs made, numbered as the assistant refers to them; each opens its page. */
function JobResults({ jobs }: { jobs: JobBlock[] }) {
  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-1.5">
        {jobs.flatMap((j) =>
          j.items.map((x) => (
            <Link key={x.assetId} href={`/library/${j.generationId}`} title={`Open result ${x.n}`} className="group relative block overflow-hidden rounded-control border border-line bg-surface-2 hover:border-accent">
              {x.type === "image" ? (
                // eslint-disable-next-line @next/next/no-img-element -- thumbnail from our /media route
                <img src={x.url.startsWith("/media/") ? `${x.url}?w=240` : x.url} alt={`Result ${x.n}`} loading="lazy" className="aspect-square w-full object-cover" />
              ) : x.type === "video" ? (
                <video src={x.url} muted playsInline preload="metadata" className="aspect-square w-full object-cover" />
              ) : (
                <span className="flex aspect-square w-full items-center justify-center text-ink-muted">
                  <Icon name={x.type === "audio" ? "music" : "text"} className="size-5" />
                </span>
              )}
              <span className="glass-2 absolute top-1 left-1 flex size-5 items-center justify-center rounded-full font-mono text-micro text-ink">{x.n}</span>
            </Link>
          )),
        )}
      </div>
      {jobs
        .filter((j) => j.status === "failed")
        .map((j) => (
          <p key={j.generationId} className="flex gap-1.5 text-caption text-danger">
            <Icon name="warning" className="mt-0.5 size-3.5" />
            <Link href={`/library/${j.generationId}`} className="min-w-0 underline-offset-2 hover:underline">
              A {j.kind} job failed{j.error ? `: ${j.error}` : ""}
            </Link>
          </p>
        ))}
    </div>
  );
}

/** Answers to pick from: one click sends it, or with `multiple` tick several and send them. */
function Choices({ options, multiple, reply }: { options: string[]; multiple: boolean; reply?: (text: string) => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  if (!multiple) {
    return (
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <button
            key={o}
            type="button"
            disabled={!reply}
            onClick={() => reply?.(o)}
            className="rounded-full border border-accent/40 bg-surface-2/60 px-3 py-1.5 text-left text-caption text-ink transition-colors enabled:hover:border-accent enabled:hover:bg-accent-soft disabled:opacity-60"
          >
            {o}
          </button>
        ))}
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => {
          const on = picked.includes(o);
          return (
            <button
              key={o}
              type="button"
              role="checkbox"
              aria-checked={on}
              disabled={!reply}
              onClick={() => setPicked((p) => (on ? p.filter((x) => x !== o) : [...p, o]))}
              className={cn(
                "rounded-full border px-3 py-1.5 text-left text-caption transition-colors disabled:opacity-60",
                on ? "border-accent bg-accent-soft text-ink" : "border-line-strong bg-surface-2/60 text-ink-muted enabled:hover:text-ink",
              )}
            >
              {on ? "✓ " : ""}
              {o}
            </button>
          );
        })}
      </div>
      {reply && (
        <Button variant="flare" size="sm" icon="check" disabled={!picked.length} onClick={() => reply(options.filter((o) => picked.includes(o)).join(", "))}>
          Send {picked.length ? `(${picked.length})` : ""}
        </Button>
      )}
    </div>
  );
}

/**
 * The assistant has stopped for you: a question (with answers to pick from), a skill step that asks
 * first, or one waiting for your review. Only the latest one in the chat can be answered here.
 */
function QuestionCard({
  kind,
  label,
  message,
  options,
  multiple,
  reply,
}: {
  kind: "ask" | "review";
  label: string;
  message: string;
  options?: string[];
  multiple?: boolean;
  reply?: (text: string) => void;
}) {
  const ask = kind === "ask";
  return (
    <div className={cn("space-y-3 rounded-card border p-4 text-body shadow-card", ask ? "border-accent/30 bg-accent-soft" : "border-warning/25 bg-warning-soft")}>
      <div className="flex gap-3">
        <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-full", ask ? "bg-accent/15 text-accent-strong" : "bg-warning/15 text-warning")}>
          <Icon name={ask ? "info" : "eye"} className="size-4" />
        </span>
        {/* The message is markdown like a reply: a review often carries a plan as a table. */}
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-micro font-medium tracking-wider text-ink-muted uppercase">{label}</p>
          <div className="text-ink">
            <ChatMarkdown text={message} />
          </div>
        </div>
      </div>
      {ask && options && options.length > 0 && <Choices options={options} multiple={Boolean(multiple)} reply={reply} />}
      {reply &&
        (ask ? (
          <p className="text-caption text-ink-muted">{options?.length ? "Or write your own answer in the box below." : "Answer in the box below."}</p>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="flare" size="sm" icon="check" onClick={() => reply("Looks good, continue.")}>
              Looks good, continue
            </Button>
            <span className="text-caption text-ink-muted">or write what to change.</span>
          </div>
        ))}
    </div>
  );
}

/** The answers in a saved result, if it carries a usable list. */
const optionList = (v: unknown) => (Array.isArray(v) && v.every((x) => typeof x === "string") && v.length ? (v as string[]) : undefined);

function Message({
  blocks,
  role,
  quotes,
  reply,
}: {
  blocks: AnyBlock[];
  role: "user" | "assistant";
  quotes: Map<string, AgentQuoteView>;
  /** Set while this message's question or checkpoint is the one the chat is waiting at: sends your answer. */
  reply?: (text: string) => void;
}) {
  const out: React.ReactNode[] = [];
  blocks.forEach((b, i) => {
    if (b.type === "text" && b.text) {
      out.push(
        role === "user" ? (
          <p key={i} className="ml-auto w-fit max-w-[calc(100%-2.5rem)] self-end whitespace-pre-wrap rounded-card rounded-br-chip border border-accent/20 bg-accent-soft px-3.5 py-2.5 text-body text-ink">
            {shownText(b.text)}
          </p>
        ) : (
          <ChatMarkdown key={i} text={b.text} />
        ),
      );
    } else if (b.type === "jobs" && b.jobs?.length) {
      out.push(<JobResults key={i} jobs={b.jobs} />);
    } else if (b.type === "attachment" && b.url) {
      out.push(
        b.media === "image" ? (
          <Link key={i} href={`/edit/${b.assetId}`} title="Open in the editor" className="ml-auto block w-fit overflow-hidden rounded-card border border-line">
            {/* eslint-disable-next-line @next/next/no-img-element -- thumbnail from our /media route */}
            <img src={b.url.startsWith("/media/") ? `${b.url}?w=240` : b.url} alt="Attached picture" className="max-h-32 max-w-full object-contain" />
          </Link>
        ) : (
          <audio key={i} controls src={b.url} aria-label="Attached audio" className="ml-auto h-9 w-full max-w-60" />
        ),
      );
    } else if (b.type === "tool_use" && b.name) {
      out.push(
        <p key={i} className="flex items-center gap-1.5 text-caption text-ink-faint">
          <Icon name="check" className="size-3.5 text-ink-muted" />
          {TOOL_LABELS[b.name] ?? b.name}
        </p>,
      );
    } else if (b.type === "tool_result") {
      const text = resultText(b);
      if (b.is_error) {
        out.push(
          <p key={i} className="flex gap-1.5 text-caption text-danger">
            <Icon name="warning" className="mt-0.5 size-3.5" />
            <span className="min-w-0">{text}</span>
          </p>,
        );
        return;
      }
      const data = parse(text);
      const q = typeof data?.quote_id === "string" ? quotes.get(data.quote_id) : undefined;
      if (q) out.push(<QuoteCard key={i} q={q} />);
      if ((data?.checkpoint === "ask" || data?.checkpoint === "review") && typeof data.message === "string") {
        const step = Number(data.step) || 0;
        out.push(
          <QuestionCard
            key={i}
            kind={data.checkpoint}
            label={data.checkpoint === "ask" ? `Before step ${step}` : `Review step ${step}`}
            message={data.message}
            options={optionList(data.options)}
            multiple={data.multiple === true}
            reply={reply}
          />,
        );
      }
      // A screenshot the Assistant took: shown here too, so the person sees what it saw.
      const shot = typeof data?.url === "string" && typeof data.asset_id === "string" && (data.screenshot === true || (typeof data.note === "string" && data.note.startsWith("Saved to the library. The picture is attached")));
      if (shot) {
        const title = typeof data.page_title === "string" && data.page_title ? data.page_title : "Screenshot";
        // Several when the Assistant used a page step by step (use_web_page): each, in order.
        const list = Array.isArray(data.shots)
          ? (data.shots as { asset_id?: unknown; url?: unknown }[]).flatMap((x) => (typeof x?.url === "string" && typeof x.asset_id === "string" ? [{ id: x.asset_id, url: x.url }] : []))
          : [{ id: String(data.asset_id), url: String(data.url) }];
        out.push(
          <div key={`shot-${i}`} className={cn("grid gap-2", list.length > 1 ? "grid-cols-2" : "grid-cols-1")}>
            {list.map((x, n) => (
              <Link key={x.id} href={`/edit/${x.id}`} title="Open in the editor" className="block w-full max-w-sm overflow-hidden rounded-card border border-line bg-surface-1">
                {/* eslint-disable-next-line @next/next/no-img-element -- a screenshot from our /media route */}
                <img src={x.url.startsWith("/media/") ? `${x.url}?w=640` : x.url} alt={title} loading="lazy" className="max-h-80 w-full object-cover object-top" />
                <span className="flex items-center gap-1.5 px-2.5 py-1.5 text-caption text-ink-muted">
                  <Icon name="image" className="size-3.5 shrink-0" />
                  <span className="truncate">{list.length > 1 ? `Step ${n + 1} of ${list.length}` : title}</span>
                </span>
              </Link>
            ))}
          </div>,
        );
      }
      if (typeof data?.ask === "string") {
        out.push(<QuestionCard key={i} kind="ask" label={data.multiple === true ? "Question · pick any" : "Question"} message={data.ask} options={optionList(data.options)} multiple={data.multiple === true} reply={reply} />);
      }
    }
  });
  return <>{out}</>;
}

async function fetchSession(url: string): Promise<AgentSessionView | null> {
  const res = await fetch(url).catch(() => null);
  return res?.ok ? ((await res.json()) as { session: AgentSessionView | null }).session : null;
}

/**
 * The Assistant's chat state (with the message being written), kept while the side column opens and closes.
 * With `page` it follows you around: a page with its own chats (`ownChat`) opens the last one started
 * there, or an empty one. Home and the remaining pages share one chat.
 */
export function useAssistant(open: boolean, page?: { path: string; ownChat: boolean }) {
  const router = useRouter();
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [session, showSession] = useState<AgentSessionView | null>(null);
  /** Goes up each time the person picks a chat or sends a message, so a slower page lookup doesn't replace it. */
  const picked = useRef(0);
  const sending = useRef(false);
  const loadingOlder = useRef(false);
  const path = page?.path;
  const ownChat = Boolean(page?.ownChat);
  function setSession(s: AgentSessionView | null) {
    picked.current += 1;
    if (!ownChat) saveShared(s?.id ?? null);
    showSession(s);
  }
  const [text, setText] = useState("");
  /** Uploads attached to the message being written. */
  const [files, setFiles] = useState<AssetView[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Reply text arriving now (shown until its finished message is saved), and the tool in use. */
  const [live, setLive] = useState("");
  const [activity, setActivity] = useState<string | null>(null);
  // A callback ref (state, not a ref object), so the returned object can be read while rendering.
  const [bottom, setBottom] = useState<HTMLDivElement | null>(null);

  async function loadSessions() {
    const res = await fetch("/api/agent/sessions");
    if (res.ok) setSessions(((await res.json()) as { sessions: SessionItem[] }).sessions);
  }

  async function openSession(id: string) {
    setError(null);
    picked.current += 1;
    const pick = picked.current;
    const s = await fetchSession(`/api/agent/sessions/${id}`);
    if (!s || picked.current !== pick) return;
    if (!ownChat) saveShared(s.id);
    showSession(s);
  }

  // A chat notification was clicked: open that chat.
  const openRef = useRef(openSession);
  useEffect(() => {
    openRef.current = openSession;
  });
  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      if (typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)) void openRef.current(id);
    };
    window.addEventListener(OPEN_CHAT, on);
    return () => window.removeEventListener(OPEN_CHAT, on);
  }, []);

  useEffect(() => {
    if (!open || sessions.length) return;
    let cancelled = false;
    fetch("/api/agent/sessions")
      .then((r) => (r.ok ? r.json() : { sessions: [] }))
      .then((d: { sessions: SessionItem[] }) => {
        if (!cancelled) setSessions(d.sessions);
      });
    return () => {
      cancelled = true;
    };
  }, [open, sessions.length]);

  const sessionId = session?.id;
  const lastId = session?.messages.at(-1)?.id;
  // Opens the chat that belongs here. Home has its own copy of this state (no `page`), so the one
  // around it does nothing there. A reply still arriving stays until you change page again.
  const place = !open || path === "/" ? null : ownChat ? path! : "shared";
  useEffect(() => {
    if (!place || sending.current) return;
    const pick = picked.current;
    const saved = place === "shared" ? window.localStorage.getItem(SHARED_CHAT_KEY) : null;
    const url = place !== "shared" ? `/api/agent/sessions?page=${encodeURIComponent(place)}` : saved && `/api/agent/sessions/${saved}`;
    let cancelled = false;
    void (async () => {
      const found = url ? await fetchSession(url) : null;
      if (cancelled || picked.current !== pick) return;
      setError(null);
      showSession(found);
    })();
    return () => {
      cancelled = true;
    };
  }, [place]);

  useEffect(() => {
    bottom?.scrollIntoView({ block: "end" });
  }, [bottom, sessionId, lastId, busy, live]);

  /** Adds the messages before the first one shown. `willAdd` runs just before, to keep the scroll position. */
  async function loadOlder(willAdd: () => void) {
    const first = session?.messages[0];
    if (!session?.older || !first || loadingOlder.current) return;
    loadingOlder.current = true;
    const res = await fetch(`/api/agent/sessions/${session.id}?before=${first.id}`).catch(() => null);
    const page = res?.ok ? ((await res.json()) as { messages: AgentMessageView[]; older: boolean }) : null;
    loadingOlder.current = false;
    if (!page) return;
    willAdd();
    showSession((s) => (s?.id === session.id && s.messages[0]?.id === first.id ? { ...s, messages: [...page.messages, ...s.messages], older: page.older } : s));
  }

  /** Sends a message and waits for the reply. False if it wasn't sent (no chat could be started). */
  async function send(message: string, attached: AssetView[] = []): Promise<boolean> {
    const trimmed = message.trim();
    if (!trimmed || busy) return false;
    setError(null);
    setBusy(true);
    picked.current += 1;
    sending.current = true;
    let id = session?.id;
    if (!id) {
      const res = await fetch("/api/agent/sessions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ page: window.location.pathname }) });
      if (!res.ok) {
        sending.current = false;
        setBusy(false);
        setError("Couldn't start a chat");
        return false;
      }
      id = ((await res.json()) as { session: { id: string } }).session.id;
    }
    if (!ownChat) saveShared(id);
    // Show the message right away while the assistant works.
    showSession((s) => ({
      id: id!,
      title: s?.title ?? "New chat",
      older: s?.older ?? false,
      quotes: s?.quotes ?? [],
      messages: [...(s?.messages ?? []), { id: "pending", role: "user", content: [...attached.map((f) => ({ type: "attachment", assetId: f.id, media: f.type, url: f.url })), { type: "text", text: trimmed }], createdAt: new Date().toISOString() }],
    }));
    setLive("");
    setActivity(null);
    try {
      await streamTurn(id, trimmed, attached.map((f) => f.id));
    } catch {
      setError("The connection dropped. The reply may still finish; reopen this chat in a moment.");
    }
    setLive("");
    setActivity(null);
    setBusy(false);
    sending.current = false;
    loadSessions();
    return true;
  }

  function addMessage(m: AgentMessageView) {
    showSession((s) =>
      s && {
        ...s,
        // The saved copy of your own message replaces the one shown while sending.
        messages: [...s.messages.filter((x) => !(x.id === "pending" && m.role === "user")), m],
      },
    );
  }

  /** Reads the turn's server-sent events and updates the chat as they arrive. */
  async function streamTurn(id: string, message: string, attachments: string[]) {
    const res = await fetch(`/api/agent/sessions/${id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: message, page: window.location.pathname, attachments, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    });
    if (!res.ok || !res.body) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setError(data.error ?? "Something went wrong");
      return;
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    // Set while a job is being started, so the page behind the chat shows it once it exists.
    let startingJob = false;
    let editedStudio = false;
    let editedBoard = false;
    let editedDesign = false;
    let editedSkill = false;
    // Tools started since the last results came back; a change refreshes the page behind the chat right away.
    let pendingWrite = false;
    // The same for open editors: they load the change as soon as its result is in.
    let pendingStudio = false;
    let pendingBoard = false;
    let pendingDesign = false;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    let openPage: string | null = null;
    let reloadPage = false;
    let openGallery: string | null = null;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let cut: number;
      while ((cut = buffer.indexOf("\n\n")) >= 0) {
        const frame = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        const event = /^event: (.*)$/m.exec(frame)?.[1];
        const data = /^data: (.*)$/m.exec(frame)?.[1];
        if (!event || !data) continue;
        const payload = JSON.parse(data) as AgentEvent & { session?: AgentSessionView | null; error?: string };
        if (event === "delta" && payload.type === "delta") {
          setActivity(null);
          setLive((t) => t + payload.text);
        } else if (event === "tool" && payload.type === "tool") {
          setActivity(ACTIVE_LABELS[payload.name] ?? payload.name);
          if (payload.name === "run_quote" || payload.name === "run_quotes") startingJob = true;
          if (editsStudio(payload.name)) editedStudio = pendingStudio = true;
          if (payload.name === "update_board") editedBoard = pendingBoard = true;
          if (DESIGN_EDITS.has(payload.name)) editedDesign = pendingDesign = true;
          if (payload.name === "create_skill" || payload.name === "update_skill") editedSkill = true;
          if (!READ_ONLY.test(payload.name)) pendingWrite = true;
        } else if (event === "message" && payload.type === "message") {
          addMessage(payload.message);
          // The assistant filtered the gallery: on home the gallery follows now; elsewhere home opens
          // once the reply is done, so this chat isn't swapped for home's while it's still arriving.
          const gallery = galleryTarget(payload.message);
          if (gallery && window.location.pathname === "/") router.push(gallery, { scroll: false });
          else if (gallery) openGallery = gallery;
          // A change's result has arrived: lists and pages behind the chat show it without a manual refresh.
          if (payload.message.role === "user" && (pendingStudio || pendingBoard || pendingDesign)) {
            announceEdits(pendingStudio, pendingBoard, pendingDesign);
            pendingStudio = pendingBoard = pendingDesign = false;
          }
          if (pendingWrite && payload.message.role === "user") {
            pendingWrite = false;
            if (refreshTimer) clearTimeout(refreshTimer);
            refreshTimer = setTimeout(() => {
              router.refresh();
              // Lists kept in the browser (the compare list) fetch again too.
              window.dispatchEvent(new Event("gen:changed"));
            }, 300);
          }
          const pageAsk = pageRequest(payload.message);
          if (pageAsk?.open && !isHome(pageAsk.open) && !isHome(window.location.pathname)) {
            // Go now, so the person watches the work: the chat stays open beside the new page.
            saveShared(id);
            router.push(pageAsk.open);
          } else if (pageAsk?.open) openPage = pageAsk.open;
          if (pageAsk?.reload) reloadPage = true;
          // The tool's result has arrived: the job is in the library now.
          if (startingJob && payload.message.role === "user") {
            startingJob = false;
            router.refresh();
          }
          // A finished text block is now in the saved messages, so the live copy goes.
          if (payload.message.role === "assistant" && (payload.message.content as AnyBlock[]).some((b) => b.type === "text")) setLive("");
        } else if (event === "done" || event === "error") {
          const latest = payload.session;
          // It has the newest messages only: older ones already loaded stay.
          if (latest)
            showSession((s) => {
              const first = latest.messages[0]?.createdAt;
              const kept = s?.id === latest.id && first ? s.messages.filter((x) => x.id !== "pending" && x.createdAt < first) : [];
              return kept.length ? { ...latest, messages: [...kept, ...latest.messages], older: s!.older } : latest;
            });
          announceEdits(editedStudio, editedBoard, editedDesign);
          // The Skills pages show the assistant's change (an open editor reloads with it).
          if (editedSkill) router.refresh();
          if (openPage) {
            // This chat stays open on the new page.
            saveShared(id);
            router.push(openPage);
          } else if (reloadPage) router.refresh();
          if (openGallery && !openPage) {
            // Home opens with this chat, so the answer that filtered its gallery is still there.
            saveShared(id);
            router.push(openGallery);
          }
          if (event === "error") setError(payload.error ?? "Something went wrong");
        }
      }
    }
  }

  /** Approves quotes: the message names each one, which is what lets the server run it. */
  function approve(qs: AgentQuoteView[]) {
    void send(qs.length === 1 ? `Yes, run quote ${qs[0].id}.` : `Yes, run quotes ${qs.map((q) => q.id).join(", ")}.`);
  }

  /**
   * Stops the reply being written. While this tab is streaming it, the stream ends with the saved
   * "Stopped." note; a reply started elsewhere (another tab, before a reload) is reloaded instead.
   */
  async function stop() {
    if (!session) return;
    const id = session.id;
    const res = await fetch(`/api/agent/sessions/${id}/stop`, { method: "POST" }).catch(() => null);
    if (!res?.ok) return setError("Couldn't stop it");
    if (busy) return;
    // The turn takes a moment to wind down and save: check until it has.
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const s = await fetchSession(`/api/agent/sessions/${id}`);
      if (s && !s.answering) {
        showSession((cur) => (cur?.id === id ? s : cur));
        return;
      }
    }
  }

  /** Takes a waiting quote away, so it can't be approved any more. */
  async function dismiss(quoteId: string) {
    if (!session) return;
    const res = await fetch(`/api/agent/sessions/${session.id}/quotes/${quoteId}`, { method: "DELETE" });
    if (!res.ok) return setError("Couldn't remove that quote");
    showSession((s) => s && { ...s, quotes: s.quotes.filter((q) => q.id !== quoteId) });
  }

  const quotes = new Map((session?.quotes ?? []).map((q) => [q.id, q]));

  // While the assistant waits for its jobs, or answers from elsewhere (woken by them, another tab),
  // the chat checks every few seconds and shows what's new. When a woken reply ends, so do the pages.
  const followId = session?.id;
  const following = !busy && Boolean(session?.answering || session?.waitingForJobs);
  const wasAnswering = useRef(false);
  const lastSeen = useRef<string | undefined>(undefined);
  const goTo = useRef<string | null>(null);
  // What this tab already shows, so a check only announces messages that are new.
  useEffect(() => {
    if (!following) lastSeen.current = lastId;
  }, [following, lastId]);
  useEffect(() => {
    if (!following || !followId) return;
    const t = setInterval(async () => {
      const s = await fetchSession(`/api/agent/sessions/${followId}`);
      if (!s) return;
      // New messages from a reply running elsewhere (e.g. woken when its jobs finished): the page
      // and any open editor load what it changed.
      const changed = s.messages.at(-1)?.id !== lastSeen.current;
      // Pages it asked to open (open_page, show_in_gallery) in the messages new since the last check.
      const from = s.messages.findIndex((m) => m.id === lastSeen.current);
      for (const m of from >= 0 ? s.messages.slice(from + 1) : []) {
        const ask = pageRequest(m);
        if (ask?.open && !isHome(ask.open) && !isHome(window.location.pathname)) {
          saveShared(s.id);
          router.push(ask.open);
        } else if (ask?.open) goTo.current = ask.open;
        else if (ask?.reload) goTo.current = goTo.current ?? "reload";
        const gallery = galleryTarget(m);
        if (gallery) goTo.current = goTo.current ?? gallery;
      }
      lastSeen.current = s.messages.at(-1)?.id;
      if (changed || (wasAnswering.current && !s.answering)) {
        announceEdits(true, true, true);
        router.refresh();
      }
      wasAnswering.current = Boolean(s.answering);
      showSession((cur) => (cur?.id === s.id ? s : cur));
      // Once the reply is done, go where it asked, with this chat still open.
      if (!s.answering && goTo.current) {
        const to = goTo.current;
        goTo.current = null;
        if (to !== "reload") {
          saveShared(s.id);
          router.push(to);
        }
      }
    }, 4000);
    return () => clearInterval(t);
  }, [following, followId, router]);

  // A reply is being written: by this tab, or (as the chat was loaded) by another one.
  const answering = busy || Boolean(session?.answering);
  return { sessions, setSessions, session, setSession, text, setText, files, setFiles, busy, answering, error, setError, live, activity, setBottom, send, stop, approve, dismiss, openSession, loadOlder, quotes };
}

export type AssistantState = ReturnType<typeof useAssistant>;

/** The conversation itself: messages, the reply arriving now, and what the Assistant is doing. */
export function AssistantMessages({ a, empty, end }: { a: AssistantState; empty?: React.ReactNode; end: (el: HTMLDivElement | null) => void }) {
  const top = useRef<HTMLDivElement>(null);
  /** Where the reader was, just before older messages are added above. */
  const was = useRef<{ height: number; top: number } | null>(null);
  const firstId = a.session?.messages[0]?.id;
  const older = a.session?.older;
  /** Your latest message: a checkpoint after it is the one the chat is waiting at. */
  const lastAsked = a.session?.messages.findLastIndex((m) => m.role === "user" && (m.content as AnyBlock[]).some((b) => b.type === "text")) ?? -1;
  const { loadOlder } = a;
  const load = useEffectEvent(() =>
    loadOlder(() => {
      const box = top.current?.parentElement;
      if (box) was.current = { height: box.scrollHeight, top: box.scrollTop };
    }),
  );
  useLayoutEffect(() => {
    const box = top.current?.parentElement;
    if (box && was.current) box.scrollTo({ top: box.scrollHeight - was.current.height + was.current.top, behavior: "instant" });
    was.current = null;
  }, [firstId]);
  // Older messages load as you scroll near the top.
  useEffect(() => {
    const el = top.current;
    if (!el || !older) return;
    const io = new IntersectionObserver((seen) => seen.some((x) => x.isIntersecting) && void load(), { root: el.parentElement, rootMargin: "400px 0px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [older, firstId]);
  return (
    <>
      <div ref={top} className="flex justify-center">
        {older && <Spinner className="size-3.5 text-ink-faint" />}
      </div>
      {!a.session?.messages.length && empty}
      {a.session?.messages.map((m, i) => (
        <Message
          key={m.id}
          role={m.role}
          blocks={m.content as AnyBlock[]}
          quotes={a.quotes}
          reply={i > lastAsked && !a.answering ? (text) => void a.send(text) : undefined}
        />
      ))}
      {a.live && <ChatMarkdown text={a.live} />}
      {a.busy && !a.live && (
        <p className="flex items-center gap-2 text-caption text-ink-muted">
          <Spinner className="size-3.5 text-accent-strong" />
          <span className="animate-pulse">{a.activity ? `${a.activity}…` : "Thinking…"}</span>
        </p>
      )}
      {!a.busy && a.session?.answering && (
        <p className="flex items-center gap-2 text-caption text-ink-muted">
          <Spinner className="size-3.5 text-accent-strong" />
          <span className="animate-pulse">Working…</span>
        </p>
      )}
      {!a.answering && Boolean(a.session?.waitingForJobs) && (
        <p className="flex flex-wrap items-center gap-2 text-caption text-ink-muted" role="status">
          <Spinner className="size-3.5 text-accent-strong" />
          <span>
            Waiting for {a.session!.waitingForJobs === 1 ? "a job" : `${a.session!.waitingForJobs} jobs`} to finish, then I&apos;ll carry on by myself.
          </span>
          <button type="button" onClick={() => void a.stop()} className="text-ink-faint underline-offset-2 hover:text-ink hover:underline">
            Don&apos;t wait
          </button>
        </p>
      )}
      {a.error && <Notice tone="danger">{a.error}</Notice>}
      <div ref={end} />
    </>
  );
}
