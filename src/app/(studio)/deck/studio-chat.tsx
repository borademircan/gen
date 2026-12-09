"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import { Icon, cn, type IconName } from "@/components/ui";
import { useAssistant } from "../assistant";
import { ChatBox, type ChatSummary } from "./chat-box";
import { SideColumn, SideResizer, useSideWidth, type Note } from "./side-column";
import type { ChatData } from "./types";

/** Full-screen editors (video studio, canvas, image editor), where a docked chat box would cover the work. */
const EDITOR = /^\/(studio|canvas|edit)\/[^/]+|^\/library\/[^/]+\/edit/;

/**
 * The home screen's chat box on every other page: docked at the bottom (behind a ✨ button in
 * editors), with the details and assistant column sliding in from the right.
 */
export function StudioChat({ data }: { data: ChatData }) {
  const path = usePathname();
  const router = useRouter();
  const [assistant, setAssistant] = useState(false);
  const a = useAssistant(true);
  const [side, setSide] = useState(false);
  const sideWidth = useSideWidth(320);
  const [expanded, setExpanded] = useState(false);
  const [summary, setSummary] = useState<ChatSummary | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const noteId = useRef(0);

  const onNote = useCallback((text: string, icon: IconName) => {
    noteId.current += 1;
    const id = noteId.current;
    setNotes((n) => [{ id, text, icon }, ...n].slice(0, 6));
  }, []);

  if (path === "/") return null;
  const editor = EDITOR.test(path);
  const open = !editor || expanded;

  function ask(text: string) {
    setSide(true);
    void a.send(text);
  }

  const roundBtn = "relative flex size-9 items-center justify-center rounded-full border border-line bg-surface-2/90 shadow-float backdrop-blur";
  const box = (
    <div className="flex w-full max-w-[568px] items-end gap-1.5">
      <div className="min-w-0 flex-1">
        <ChatBox
          data={data}
          assistant={assistant}
          setAssistant={setAssistant}
          onAsk={ask}
          chat={a}
          onCreated={() => {
            onNote("Started. It shows on Home while it runs.", "sparkles");
            router.refresh();
          }}
          onNote={onNote}
          onSummary={setSummary}
          saveTo={null}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        {editor && (
          <button type="button" aria-label="Hide the chat box" data-tip="Hide" data-tip-pos="end" onClick={() => setExpanded(false)} className={cn(roundBtn, "text-ink-muted hover:text-ink")}>
            <Icon name="x" className="size-4" />
          </button>
        )}
        <button
          type="button"
          aria-label={side ? "Hide details and assistant" : "Details and assistant"}
          aria-expanded={side}
          data-tip={side ? "Hide details and assistant" : "Details and assistant"}
          data-tip-pos="end"
          onClick={() => setSide((s) => !s)}
          className={cn(roundBtn, side ? "text-brand-mist" : "text-ink-muted hover:text-ink")}
        >
          <Icon name="layers" className="size-4" />
          {a.busy && <span className="absolute top-1 right-1 size-2 animate-pulse rounded-full bg-brand-mist" />}
        </button>
      </div>
    </div>
  );

  return (
    <>
      {open &&
        (editor ? (
          <div className="pointer-events-none fixed inset-x-0 bottom-3 z-40 flex justify-center px-2">
            <div className="pointer-events-auto flex w-full justify-center">{box}</div>
          </div>
        ) : (
          <div className="pointer-events-none sticky bottom-3 z-30 mt-8 flex justify-center">
            <div className="pointer-events-auto flex w-full justify-center">{box}</div>
          </div>
        ))}
      {!open && (
        <button
          type="button"
          aria-label="Open the chat box"
          data-tip="Make or ask"
          data-tip-pos="end"
          onClick={() => setExpanded(true)}
          className="fixed right-4 bottom-4 z-40 flex size-11 items-center justify-center rounded-full border border-line-strong bg-surface-2/95 text-brand-mist shadow-float backdrop-blur"
        >
          <Icon name="sparkles" className="size-5" />
          {a.busy && <span className="absolute top-1.5 right-1.5 size-2 animate-pulse rounded-full bg-brand-mist" />}
        </button>
      )}
      {side && (
        <aside aria-label="Details and assistant" style={{ width: `min(${sideWidth}px, 88vw)` }} className="fixed inset-y-0 right-0 z-50 flex flex-col border-l border-line bg-surface-1/95 shadow-float backdrop-blur-xl">
          <SideResizer width={sideWidth} />
          <div className="flex justify-end p-1.5">
            <button type="button" aria-label="Close" onClick={() => setSide(false)} className="flex size-8 items-center justify-center rounded-full text-ink-muted hover:bg-white/8">
              <Icon name="x" className="size-4" />
            </button>
          </div>
          <div className="min-h-0 flex-1">
            <SideColumn a={a} assistant={assistant} summary={summary} notes={notes} />
          </div>
        </aside>
      )}
    </>
  );
}
