"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { AgentEvent, AgentMessageView, AgentQuoteView, AgentSessionView } from "@/lib/agent";
import type { AssetView } from "@/lib/generations";
import { formatUsd } from "@/lib/pricing";
import { Badge, Button, Icon, Notice, Spinner, cn } from "@/components/ui";
import { ChatMarkdown } from "./chat-markdown";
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
  run_quote: "Started a job",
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
          <p key={i} className="ml-auto w-fit max-w-[calc(100%-2.5rem)] self-end whitespace-pre-wrap rounded-card rounded-br-chip border border-accent/20 bg-accent-soft px-3.5 py-2.5 text-body text-ink">
            {b.text}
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
      if (q) out.push(<QuoteCard key={i} q={q} onApprove={onApprove} busy={busy} />);
    }
  });
  return <>{out}</>;
}

/** The Assistant's chat state (with the message being written), kept while the side column opens and closes. */
export function useAssistant(open: boolean) {
  const router = useRouter();
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [session, setSession] = useState<AgentSessionView | null>(null);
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

  /** Sends a message and waits for the reply. False if it wasn't sent (no chat could be started). */
  async function send(message: string, attached: AssetView[] = []): Promise<boolean> {
    const trimmed = message.trim();
    if (!trimmed || busy) return false;
    setError(null);
    setBusy(true);
    let id = session?.id;
    if (!id) {
      const res = await fetch("/api/agent/sessions", { method: "POST" });
      if (!res.ok) {
        setBusy(false);
        setError("Couldn't start a chat");
        return false;
      }
      id = ((await res.json()) as { session: { id: string } }).session.id;
    }
    // Show the message right away while the assistant works.
    setSession((s) => ({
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
    loadSessions();
    return true;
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
          if (payload.name === "run_quote") startingJob = true;
          if (STUDIO_EDITS.has(payload.name)) editedStudio = true;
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
          if (payload.session) setSession(payload.session);
          if (editedStudio) window.dispatchEvent(new Event(STUDIO_CHANGED));
          if (openGallery) router.push(openGallery);
          if (event === "error") setError(payload.error ?? "Something went wrong");
        }
      }
    }
  }

  const quotes = new Map((session?.quotes ?? []).map((q) => [q.id, q]));

  return { sessions, setSessions, session, setSession, text, setText, files, setFiles, busy, error, setError, live, activity, setBottom, send, openSession, quotes };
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
