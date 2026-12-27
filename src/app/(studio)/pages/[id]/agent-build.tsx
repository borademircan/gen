"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, IconButton, Textarea, cn } from "@/components/ui";
import type { AgentBuild, BuildComment } from "@/lib/webpages/agents";
import { BUILD_MESSAGE, buildStageHtml, COMMENT_MODE_MESSAGE, PICK_MESSAGE, PINS_MESSAGE, withCommenting } from "@/lib/webpages/build-stage";
import { useLiveBuild } from "../../use-live-build";
import { WebFrame } from "./web-frame";

const POLL_MS = 700;
type Pick = { section: string; part: string; path: string; excerpt: string; tag: string; rect: { x: number; y: number; w: number; h: number } };
/** Where the comment box sits in the frame's box, worked out when the person clicks. */
type Placed = Pick & { left: number; top: number };
const STATUS: Record<BuildComment["status"], string> = { queued: "waiting for its agent", applying: "being applied", done: "done", failed: "couldn't be applied" };
const DOT: Record<BuildComment["status"], string> = { queued: "bg-[#a855f7]", applying: "animate-pulse bg-warning", done: "bg-success", failed: "bg-danger" };

/**
 * The page's frame: while a team of agents builds it, the page as they write it, live, with each
 * agent's cursor and frame and the counters (lib/webpages/build-stage); once it's finished, the page
 * itself, in the same frame (so a fullscreen view carries on). Comment mode pins a note to any part:
 * during the build its section's agent takes it in; on the finished page it makes a new version.
 * `fallback` shows while a page is written the usual way (one Claude), which has no live build.
 */
export function AgentBuildView({ id, title, pending, finalDoc, fallback }: { id: string; title: string; pending: boolean; finalDoc: string | null; fallback: ReactNode }) {
  const router = useRouter();
  const [build, setBuild] = useState<AgentBuild | null | undefined>(undefined);
  const [commenting, setCommenting] = useState(false);
  const [pick, setPick] = useState<Placed | null>(null);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const loaded = useRef(false);
  const last = useRef<AgentBuild | null>(null);
  const mode = useRef(false);
  const stage = useMemo(() => buildStageHtml(), []);
  const finished = useMemo(() => (finalDoc ? withCommenting(finalDoc) : null), [finalDoc]);

  const post = (msg: Record<string, unknown>) => loaded.current && frame.current?.contentWindow?.postMessage(msg, "*");
  const send = (b: AgentBuild | null) => {
    if (!b) return;
    post({
      type: BUILD_MESSAGE,
      phase: b.phase,
      css: b.css,
      title: b.title,
      sections: b.sections,
      planText: b.planText ?? "",
      twCss: b.twCss ?? "",
      planThinking: b.planThinking ?? "",
      brief: b.brief ?? "",
      seconds: Math.round((Date.now() - b.startedAt) / 1000),
    });
    post({ type: PINS_MESSAGE, pins: b.comments.map((c) => ({ n: c.n, section: c.section, path: c.path, status: c.status })) });
  };

  // Each change as it happens (streamed into the frame); finished (or stopped): the page itself loads in its place.
  useLiveBuild<AgentBuild>(pending ? `/api/pages/${id}/build` : null, (b) => {
    setBuild(b);
    last.current = b;
    send(b);
    if (b && (b.phase === "done" || b.phase === "failed")) {
      setTimeout(() => router.refresh(), 1200);
      return true;
    }
    return !b;
  }, POLL_MS);

  // The frame says where the person clicked in comment mode.
  useEffect(() => {
    const on = (e: MessageEvent) => {
      const f = frame.current;
      if (!f || e.source !== f.contentWindow || e.data?.type !== PICK_MESSAGE) return;
      const p = e.data as Pick;
      // Under the clicked element, inside the frame's box (so fullscreen shows it too), kept within it.
      const boxW = f.parentElement?.clientWidth ?? 800;
      const boxH = f.parentElement?.clientHeight ?? 600;
      // Under the clicked element, or above it when it's low in the frame, kept inside the box.
      const below = f.offsetTop + p.rect.y + p.rect.h + 8;
      const top = below + 210 > boxH ? f.offsetTop + p.rect.y - 210 : below;
      setPick({ ...p, left: Math.max(8, Math.min(f.offsetLeft + p.rect.x, boxW - 330)), top: Math.max(8, Math.min(top, boxH - 210)) });
      setNote("");
      setSaid(null);
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, []);

  const toggleComment = () => {
    const next = !commenting;
    setCommenting(next);
    mode.current = next;
    post({ type: COMMENT_MODE_MESSAGE, on: next });
    if (!next) setPick(null);
  };

  async function submit() {
    if (!pick || !note.trim()) return;
    setSending(true);
    const res = await fetch(`/api/pages/${id}/comments`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ section: pick.section, part: pick.part, path: pick.path, excerpt: pick.excerpt, text: note }),
    }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { comment?: BuildComment; page?: { id: string }; error?: string } | undefined;
    setSending(false);
    if (!res?.ok) return setSaid(data?.error ?? "Couldn't send the comment. Try again.");
    if (data?.page) return router.push(`/pages/${data.page.id}`);
    const sec = last.current?.sections.find((s) => s.id === pick.section);
    const part = sec?.parts.find((x) => x.id === pick.part);
    const who = part ? `Agent ${part.agent}` : "the team";
    setSaid(`Sent to ${who}: ${part?.status === "waiting" || (!part && sec?.status === "waiting") ? "it's in the brief for when they get there" : "they rewrite that part with it"}.`);
    setPick(null);
    setNote("");
  }

  const onLoad = () => {
    loaded.current = true;
    send(last.current);
    post({ type: COMMENT_MODE_MESSAGE, on: mode.current });
  };

  const overlay = pick ? (
      <div
        role="dialog"
        aria-label="Comment on this part"
        className="absolute z-[45] w-80 max-w-[calc(100%-16px)] space-y-2 rounded-card border border-line-strong bg-surface-2 p-3 text-caption text-ink shadow-float"
        style={{ left: pick.left, top: pick.top }}
      >
        <p className="truncate text-ink-muted">
          {pick.tag}
          {pick.excerpt ? `: "${pick.excerpt}"` : ""}
        </p>
        <Textarea
          autoFocus
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void submit();
            if (e.key === "Escape") setPick(null);
          }}
          rows={3}
          maxLength={1000}
          placeholder={finalDoc ? "What should change here? (makes a new version)" : "What should change here? Its agent takes it in."}
        />
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={() => setPick(null)}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" busy={sending} disabled={sending || !note.trim()} onClick={() => void submit()}>
            {finalDoc ? "Make the change" : "Send to the agent"}
          </Button>
        </div>
        {said && <p className="text-danger">{said}</p>}
      </div>
    ) : null;
  const tools = (
    <IconButton
      icon="edit"
      label={commenting ? "Stop commenting" : "Comment on a part of the page"}
      size="sm"
      variant={commenting ? "primary" : undefined}
      aria-pressed={commenting}
      onClick={toggleComment}
    />
  );
  const hint = commenting ? <p className="text-caption text-brand-mist">Comment mode: click any part of the page to leave a note on it. Press the pencil again to stop.</p> : null;

  // Finished: the page itself, in the same frame.
  if (finished)
    return (
      <div className="space-y-2">
        {hint}
        <WebFrame srcDoc={finished} title={title} frameRef={frame} onLoad={onLoad} tools={tools} overlay={overlay} />
        {false}
      </div>
    );
  if (build === null) return <>{fallback}</>;
  if (build === undefined) return null;
  const written = build.sections.filter((s) => s.status === "done").length;
  return (
    <div className="space-y-2">
      {hint ?? (
        <p className="text-caption text-ink-muted" role="status">
          {build.phase === "planning"
            ? "The planner agent is planning the page: its look and its sections."
            : build.phase === "reviewing"
              ? "Every section is written. A reviewer agent per section is checking it and fixing what looks wrong."
              : build.phase === "failed"
                ? `The build stopped: ${build.error ?? "unknown error"}`
                : `A team of ${build.agents} agents is building "${build.title}", one section at a time: ${written} of ${build.sections.length} sections done. Use the pencil to comment on any part.`}
        </p>
      )}
      <WebFrame srcDoc={stage} title="The agents building the page" frameRef={frame} onLoad={onLoad} tools={tools} overlay={overlay} />
      {(build.comments.length > 0 || said) && (
        <div className="space-y-1.5">
          {said && <p className="text-caption text-ink-muted">{said}</p>}
          <ol className="space-y-1">
            {build.comments.map((c) => {
              const s = build.sections.find((x) => x.id === c.section);
              const pt = s?.parts.find((x) => x.id === c.part);
              return (
                <li key={c.id} className="flex items-start gap-2 text-caption">
                  <span className={cn("mt-1 size-2 shrink-0 rounded-full", DOT[c.status])} aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="font-medium text-ink">
                      {c.n}. {c.text}
                    </span>{" "}
                    <span className="text-ink-faint">
                      · {pt ? `Agent ${pt.agent}` : "The team"} ({s?.name}
                      {pt ? ` · ${pt.id}` : ""}) · {STATUS[c.status]}
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </div>
  );
}
