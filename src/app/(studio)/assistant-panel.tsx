"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { AgentEvent, AgentMessageView, AgentQuoteView, AgentSessionView } from "@/lib/agent";
import { formatUsd } from "@/lib/pricing";
import { Badge, Button, Icon, IconButton, IconTile, Notice, Select, Spinner, cn } from "@/components/ui";
import { ChatMarkdown } from "./chat-markdown";
import { ConfirmDeleteButton } from "./confirm-delete-button";
import { STUDIO_CHANGED } from "./studio/studio-events";

const WIDTH_KEY = "assistant-width";
const LAST_CHAT_KEY = "gen-last-chat";
const DEFAULT_WIDTH = 416;
const MIN_WIDTH = 320;
const MAX_WIDTH = 960;
// Never so wide that the page beside it gets squeezed out.
const clampWidth = (w: number) => Math.round(Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, typeof window === "undefined" ? w : window.innerWidth - 640, w)));

type SessionItem = { id: string; title: string; updatedAt: string };
type AnyBlock = { type: string; text?: string; name?: string; input?: unknown; content?: unknown; is_error?: boolean; tool_use_id?: string };

const TOOL_LABELS: Record<string, string> = {
  list_models: "Checked the models",
  list_characters: "Looked up characters",
  list_avatars: "Looked up avatars",
  list_apps: "Looked up apps",
  search_library: "Searched the library",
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
  run_quote: "Started a job",
};

/** Shown while a tool is running. */
const ACTIVE_LABELS: Record<string, string> = {
  list_models: "Checking the models",
  list_characters: "Looking up characters",
  list_avatars: "Looking up avatars",
  list_apps: "Looking up apps",
  search_library: "Searching the library",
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
  run_quote: "Starting the job",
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
const STUDIO_EDITS = new Set(["add_stock_to_studio", "add_studio_scene", "update_studio_scene", "add_studio_sound", "add_studio_overlay", "change_studio_overlay", "run_quote", "render_studio_project"]);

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

function QuoteCard({ q, onApprove, busy }: { q: AgentQuoteView; onApprove: (q: AgentQuoteView) => void; busy: boolean }) {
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
      ) : del ? (
        <Button variant="danger" size="sm" icon="trash" onClick={() => onApprove(q)} disabled={busy} className="bg-danger! text-canvas!">
          Delete for good
        </Button>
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
        <Button variant="flare" size="sm" icon="play" onClick={() => onApprove(q)} disabled={busy}>
          Approve and run ({formatUsd(q.estMicros)})
        </Button>
      )}
    </div>
  );
}

function Message({ blocks, role, quotes, onApprove, busy }: {
  blocks: AnyBlock[];
  role: "user" | "assistant";
  quotes: Map<string, AgentQuoteView>;
  onApprove: (q: AgentQuoteView) => void;
  busy: boolean;
}) {
  const out: React.ReactNode[] = [];
  blocks.forEach((b, i) => {
    if (b.type === "text" && b.text) {
      out.push(
        role === "user" ? (
          <p key={i} className="ml-10 w-fit max-w-full self-end whitespace-pre-wrap rounded-card rounded-br-chip border border-accent/20 bg-accent-soft px-3.5 py-2.5 text-body text-ink">
            {b.text}
          </p>
        ) : (
          <ChatMarkdown key={i} text={b.text} />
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
      if (q) out.push(<QuoteCard key={i} q={q} onApprove={onApprove} busy={busy} />);
    }
  });
  return <>{out}</>;
}

export function AssistantPanel() {
  const [open, setOpen] = useState(false);
  // Width of the panel on wide screens: drag its left edge (or use the arrow keys on it); remembered.
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  useEffect(() => {
    const saved = Number(window.localStorage.getItem(WIDTH_KEY));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once after mount, so the server render matches
    if (saved) setWidth(clampWidth(saved));
  }, []);
  function resizeTo(w: number) {
    const v = clampWidth(w);
    setWidth(v);
    window.localStorage.setItem(WIDTH_KEY, String(v));
  }
  function startResize(e: React.PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = width;
    const mv = (ev: PointerEvent) => resizeTo(w0 + (x0 - ev.clientX));
    const up = () => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
  }
  const {
    sessions,
    setSessions,
    session,
    setSession,
    text,
    setText,
    busy,
    error,
    setError,
    live,
    activity,
    setBottom,
    send,
    openSession,
    quotes,
  } = useAssistant(open);
  // Home has the assistant built into its chat box and side column.
  const home = usePathname() === "/";
  if (home) return null;

  return (
    <>
      {!open && (
        <IconButton
          icon="sparkles"
          label="Assistant"
          tip="end"
          variant="flare"
          size="lg"
          onClick={() => setOpen(true)}
          className="fixed right-5 bottom-5 z-40"
          aria-expanded={false}
        />
      )}

      {open && (
        <aside
          className="fixed top-0 right-0 bottom-0 z-30 flex w-full max-w-md flex-col border-l border-line-strong bg-surface-1/95 shadow-float backdrop-blur-xl md:sticky md:z-auto md:h-screen md:w-[var(--chat-w)] md:max-w-none md:shrink-0 md:bg-surface-1/70 md:shadow-none"
          style={{ "--chat-w": `${width}px` } as React.CSSProperties}
          aria-label="Assistant"
        >
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize the Assistant (drag, or use the arrow keys; double-click resets)"
            aria-valuenow={width}
            aria-valuemin={MIN_WIDTH}
            aria-valuemax={MAX_WIDTH}
            tabIndex={0}
            title="Drag to resize · double-click to reset"
            onPointerDown={startResize}
            onDoubleClick={() => resizeTo(DEFAULT_WIDTH)}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                e.preventDefault();
                resizeTo(width + (e.key === "ArrowLeft" ? 32 : -32));
              }
            }}
            className="absolute inset-y-0 -left-1 z-10 hidden w-2 cursor-col-resize transition-colors hover:bg-accent/40 focus-visible:bg-accent/60 focus-visible:outline-none md:block"
          />
          <header className="flex flex-wrap items-center gap-1.5 border-b border-line px-3 py-3">
            <IconTile icon="generate" size="sm" />
            <Select
              value={session?.id ?? ""}
              onChange={(e) => (e.target.value ? openSession(e.target.value) : setSession(null))}
              className="min-w-0 flex-1 [&>select]:h-9 [&>select]:truncate [&>select]:rounded-full [&>select]:pl-3.5"
              aria-label="Chat"
            >
              <option value="">New chat</option>
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </Select>
            <IconButton
              icon="plus"
              label="New chat"
              tip="bottom"
              variant="ghost"
              onClick={() => {
                setSession(null);
                setError(null);
              }}
            />
            {session && !busy && (
              <ConfirmDeleteButton
                key={session.id}
                url={`/api/agent/sessions/${session.id}`}
                name={session.title}
                question="Delete chat?"
                onDone={() => {
                  setSessions((list) => list.filter((x) => x.id !== session.id));
                  setSession(null);
                  setError(null);
                }}
              />
            )}
            <IconButton icon="x" label="Close assistant" tip="end" variant="ghost" onClick={() => setOpen(false)} aria-expanded={true} />
          </header>

          <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-4 py-4">
            {!session?.messages.length && (
              <div className="flex flex-col items-center gap-3 px-4 py-10 text-center text-body text-ink-muted">
                <span className="flex size-12 items-center justify-center rounded-full bg-accent-soft text-accent-strong">
                  <Icon name="sparkles" className="size-5" />
                </span>
                <p className="text-ink-soft">Ask for an image, a video or a talking clip, or ask about past work.</p>
                <p className="max-w-xs text-caption text-ink-faint">
                  Anything that costs money is priced first and only runs when you approve it.
                </p>
              </div>
            )}
            {session?.messages.map((m) => (
              <Message
                key={m.id}
                role={m.role}
                blocks={m.content as AnyBlock[]}
                quotes={quotes}
                busy={busy}
                onApprove={(q) => send(`Yes, run quote ${q.id}.`)}
              />
            ))}
            {live && <ChatMarkdown text={live} />}
            {busy && !live && (
              <p className="flex items-center gap-2 text-caption text-ink-muted">
                <Spinner className="size-3.5 text-accent-strong" />
                <span className="animate-pulse">{activity ? `${activity}…` : "Thinking…"}</span>
              </p>
            )}
            {error && <Notice tone="danger">{error}</Notice>}
            <div ref={setBottom} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              send(text);
            }}
            className="glass-3 m-3 mt-0 flex items-end gap-2 rounded-panel py-2 pr-2 pl-4"
          >
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send(text);
                }
              }}
              rows={2}
              maxLength={4000}
              placeholder="Message the assistant"
              className="max-h-40 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-body leading-relaxed text-ink outline-none placeholder:text-ink-faint"
            />
            <IconButton type="submit" icon="right" label="Send" tip="end" variant="flare" disabled={busy || !text.trim()} busy={busy} />

          </form>
        </aside>
      )}
    </>
  );
}

/** The Assistant's chat state, shared by the side panel and the home screen's conversation column. */
export function useAssistant(open: boolean) {
  const router = useRouter();
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [session, setSession] = useState<AgentSessionView | null>(null);
  const [text, setText] = useState("");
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
    const res = await fetch(`/api/agent/sessions/${id}`);
    if (res.ok) setSession(((await res.json()) as { session: AgentSessionView }).session);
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

  // The chat you were in follows you from page to page (and survives a reload).
  useEffect(() => {
    if (!open) return;
    const saved = window.localStorage.getItem(LAST_CHAT_KEY);
    if (!saved) return;
    let cancelled = false;
    fetch(`/api/agent/sessions/${saved}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { session: AgentSessionView } | null) => {
        if (!cancelled && d) setSession((s) => s ?? d.session);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);
  const sessionId = session?.id;
  useEffect(() => {
    if (sessionId) window.localStorage.setItem(LAST_CHAT_KEY, sessionId);
  }, [sessionId]);

  useEffect(() => {
    bottom?.scrollIntoView({ block: "end" });
  }, [bottom, session, busy, live]);

  async function send(message: string) {
    const trimmed = message.trim();
    if (!trimmed || busy) return;
    setError(null);
    setBusy(true);
    let id = session?.id;
    if (!id) {
      const res = await fetch("/api/agent/sessions", { method: "POST" });
      if (!res.ok) {
        setBusy(false);
        setError("Couldn't start a chat");
        return;
      }
      id = ((await res.json()) as { session: { id: string } }).session.id;
    }
    // Show the message right away while the assistant works.
    setSession((s) => ({
      id: id!,
      title: s?.title ?? "New chat",
      quotes: s?.quotes ?? [],
      messages: [...(s?.messages ?? []), { id: "pending", role: "user", content: [{ type: "text", text: trimmed }], createdAt: new Date().toISOString() }],
    }));
    setText("");
    setLive("");
    setActivity(null);
    try {
      await streamTurn(id, trimmed);
    } catch {
      setError("The connection dropped. The reply may still finish; reopen this chat in a moment.");
    }
    setLive("");
    setActivity(null);
    setBusy(false);
    loadSessions();
  }

  function addMessage(m: AgentMessageView) {
    setSession((s) =>
      s && {
        ...s,
        // The saved copy of your own message replaces the one shown while sending.
        messages: [...s.messages.filter((x) => !(x.id === "pending" && m.role === "user")), m],
      },
    );
  }

  /** Reads the turn's server-sent events and updates the chat as they arrive. */
  async function streamTurn(id: string, message: string) {
    const res = await fetch(`/api/agent/sessions/${id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: message, page: window.location.pathname }),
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
          if (payload.name === "run_quote") startingJob = true;
          if (STUDIO_EDITS.has(payload.name)) editedStudio = true;
        } else if (event === "message" && payload.type === "message") {
          addMessage(payload.message);
          // The tool's result has arrived: the job is in the library now.
          if (startingJob && payload.message.role === "user") {
            startingJob = false;
            router.refresh();
          }
          // A finished text block is now in the saved messages, so the live copy goes.
          if (payload.message.role === "assistant" && (payload.message.content as AnyBlock[]).some((b) => b.type === "text")) setLive("");
        } else if (event === "done" || event === "error") {
          if (payload.session) setSession(payload.session);
          if (editedStudio) window.dispatchEvent(new Event(STUDIO_CHANGED));
          if (event === "error") setError(payload.error ?? "Something went wrong");
        }
      }
    }
  }

  const quotes = new Map((session?.quotes ?? []).map((q) => [q.id, q]));

  return { sessions, setSessions, session, setSession, text, setText, busy, error, setError, live, activity, setBottom, send, openSession, quotes };
}

export type AssistantState = ReturnType<typeof useAssistant>;

/** The conversation itself: messages, the reply arriving now, and what the Assistant is doing. */
export function AssistantMessages({ a, empty, end }: { a: AssistantState; empty?: React.ReactNode; end: (el: HTMLDivElement | null) => void }) {
  return (
    <>
      {!a.session?.messages.length && empty}
      {a.session?.messages.map((m) => (
        <Message key={m.id} role={m.role} blocks={m.content as AnyBlock[]} quotes={a.quotes} busy={a.busy} onApprove={(q) => a.send(`Yes, run quote ${q.id}.`)} />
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
