"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { AgentEvent, AgentMessageView, AgentQuoteView, AgentSessionView } from "@/lib/agent";
import type { AssetView } from "@/lib/generations";
import { formatUsd } from "@/lib/pricing";
import { Badge, Button, Icon, Notice, Spinner, cn } from "@/components/ui";
import { ChatMarkdown } from "./chat-markdown";
import { CANVAS_CHANGED } from "./canvas/canvas-events";
import { STUDIO_CHANGED } from "./studio/studio-events";

const LAST_CHAT_KEY = "gen-last-chat";

type SessionItem = { id: string; title: string; updatedAt: string };
type AnyBlock = { type: string; text?: string; name?: string; input?: unknown; content?: unknown; is_error?: boolean; tool_use_id?: string; assetId?: string; media?: "image" | "audio"; url?: string };

const TOOL_LABELS: Record<string, string> = {
  list_models: "Checked the models",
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
  run_quote: "Started a job",
  run_quotes: "Started the approved jobs",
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
  list_studio_projects: "Looking up Studio projects",
  get_studio_project: "Reading the Studio project",
  search_stock: "Searching stock on Pexels",
  add_stock_to_studio: "Adding it to the project",
  create_studio_project: "Creating a Studio project",
  add_studio_scene: "Adding a scene",
  update_studio_scene: "Changing a scene",
  list_library_audio: "Looking up audio",
  add_studio_sound: "Adding a sound",
  add_studio_overlay: "Writing an overlay",
  change_studio_overlay: "Changing an overlay",
  quote_studio_clip: "Pricing a scene clip",
  quote_studio_voice: "Pricing a voice-over line",
  quote_studio_music: "Pricing the music",
  render_studio_project: "Starting the render",
};
/** Tools that change a Studio project; the open editor reloads it after the turn. */
const STUDIO_EDITS = new Set(["add_stock_to_studio", "add_studio_scene", "update_studio_scene", "add_studio_sound", "add_studio_overlay", "change_studio_overlay", "run_quote", "run_quotes", "render_studio_project"]);

function resultText(b: AnyBlock): string {
  if (typeof b.content === "string") return b.content;
  if (Array.isArray(b.content)) return (b.content as AnyBlock[]).map((c) => c.text ?? "").join("");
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
  // Deletes are always confirmed one by one.
  const jobs = waiting.filter((q) => q.kind === "job");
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
                <Button variant="danger" size="sm" icon="trash" onClick={() => a.approve([q])} disabled={a.busy} className="bg-danger! text-canvas!">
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
    </section>
  );
}

function Message({ blocks, role, quotes }: { blocks: AnyBlock[]; role: "user" | "assistant"; quotes: Map<string, AgentQuoteView> }) {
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
 * there; where there's none, the chat you were in stays.
 */
export function useAssistant(open: boolean, page?: { path: string; ownChat: boolean }) {
  const router = useRouter();
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [session, showSession] = useState<AgentSessionView | null>(null);
  /** Goes up each time the person picks a chat or sends a message, so a slower page lookup doesn't replace it. */
  const picked = useRef(0);
  const sending = useRef(false);
  /** Home keeps its own chat state, so after a visit there the chat to carry on is the one saved by it. */
  const cameFromHome = useRef(false);
  function setSession(s: AgentSessionView | null) {
    picked.current += 1;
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
    if (s && picked.current === pick) showSession(s);
  }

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

  // The chat you were in survives a reload.
  useEffect(() => {
    if (!open) return;
    const saved = window.localStorage.getItem(LAST_CHAT_KEY);
    if (!saved) return;
    let cancelled = false;
    void fetchSession(`/api/agent/sessions/${saved}`).then((found) => {
      if (!cancelled && found) showSession((s) => s ?? found);
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  // A new page: its own last chat, else the one you were in. A reply still arriving is never swapped away.
  const path = page?.path;
  const ownChat = page?.ownChat;
  useEffect(() => {
    if (path === undefined) return;
    if (path === "/") {
      cameFromHome.current = true;
      return;
    }
    if (sending.current) return;
    const pick = picked.current;
    let cancelled = false;
    void (async () => {
      let found = ownChat ? await fetchSession(`/api/agent/sessions?page=${encodeURIComponent(path)}`) : null;
      const saved = cameFromHome.current ? window.localStorage.getItem(LAST_CHAT_KEY) : null;
      if (!found && saved) found = await fetchSession(`/api/agent/sessions/${saved}`);
      if (cancelled) return;
      cameFromHome.current = false;
      if (found && picked.current === pick) {
        setError(null);
        showSession(found);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [path, ownChat]);

  const sessionId = session?.id;
  useEffect(() => {
    if (sessionId) window.localStorage.setItem(LAST_CHAT_KEY, sessionId);
  }, [sessionId]);

  useEffect(() => {
    bottom?.scrollIntoView({ block: "end" });
  }, [bottom, session, busy, live]);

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
    // Show the message right away while the assistant works.
    showSession((s) => ({
      id: id!,
      title: s?.title ?? "New chat",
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
      body: JSON.stringify({ text: message, page: window.location.pathname, attachments }),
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
          if (STUDIO_EDITS.has(payload.name)) editedStudio = true;
          if (payload.name === "update_board") editedBoard = true;
        } else if (event === "message" && payload.type === "message") {
          addMessage(payload.message);
          // The assistant filtered the gallery: on home the gallery follows now; elsewhere home opens
          // once the reply is done, so this chat isn't swapped for home's while it's still arriving.
          const gallery = galleryTarget(payload.message);
          if (gallery && window.location.pathname === "/") router.push(gallery, { scroll: false });
          else if (gallery) openGallery = gallery;
          // The tool's result has arrived: the job is in the library now.
          if (startingJob && payload.message.role === "user") {
            startingJob = false;
            router.refresh();
          }
          // A finished text block is now in the saved messages, so the live copy goes.
          if (payload.message.role === "assistant" && (payload.message.content as AnyBlock[]).some((b) => b.type === "text")) setLive("");
        } else if (event === "done" || event === "error") {
          if (payload.session) showSession(payload.session);
          if (editedStudio) window.dispatchEvent(new Event(STUDIO_CHANGED));
          if (editedBoard) window.dispatchEvent(new Event(CANVAS_CHANGED));
          if (openGallery) router.push(openGallery);
          if (event === "error") setError(payload.error ?? "Something went wrong");
        }
      }
    }
  }

  /** Approves quotes: the message names each one, which is what lets the server run it. */
  function approve(qs: AgentQuoteView[]) {
    void send(qs.length === 1 ? `Yes, run quote ${qs[0].id}.` : `Yes, run quotes ${qs.map((q) => q.id).join(", ")}.`);
  }

  /** Takes a waiting quote away, so it can't be approved any more. */
  async function dismiss(quoteId: string) {
    if (!session) return;
    const res = await fetch(`/api/agent/sessions/${session.id}/quotes/${quoteId}`, { method: "DELETE" });
    if (!res.ok) return setError("Couldn't remove that quote");
    showSession((s) => s && { ...s, quotes: s.quotes.filter((q) => q.id !== quoteId) });
  }

  const quotes = new Map((session?.quotes ?? []).map((q) => [q.id, q]));

  return { sessions, setSessions, session, setSession, text, setText, files, setFiles, busy, error, setError, live, activity, setBottom, send, approve, dismiss, openSession, quotes };
}

export type AssistantState = ReturnType<typeof useAssistant>;

/** The conversation itself: messages, the reply arriving now, and what the Assistant is doing. */
export function AssistantMessages({ a, empty, end }: { a: AssistantState; empty?: React.ReactNode; end: (el: HTMLDivElement | null) => void }) {
  return (
    <>
      {!a.session?.messages.length && empty}
      {a.session?.messages.map((m) => (
        <Message key={m.id} role={m.role} blocks={m.content as AnyBlock[]} quotes={a.quotes} />
      ))}
      {a.live && <ChatMarkdown text={a.live} />}
      {a.busy && !a.live && (
        <p className="flex items-center gap-2 text-caption text-ink-muted">
          <Spinner className="size-3.5 text-accent-strong" />
          <span className="animate-pulse">{a.activity ? `${a.activity}…` : "Thinking…"}</span>
        </p>
      )}
      {a.error && <Notice tone="danger">{a.error}</Notice>}
      <div ref={end} />
    </>
  );
}
