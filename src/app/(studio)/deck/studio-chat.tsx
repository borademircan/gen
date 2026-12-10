"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Icon, cn, type IconName } from "@/components/ui";
import { useAssistant } from "../assistant";
import { ChatBox, type ChatSummary } from "./chat-box";
import { SideColumn, SideResizer, useSideWidth, type Note } from "./side-column";
import type { ChatData } from "./types";

/** Canvas and the image editor, where a docked chat box would cover the work: it waits behind a button there. */
const EDITOR = /^\/(canvas|edit)\/[^/]+|^\/library\/[^/]+\/edit/;
/** The video studio: no chat box, so the editor gets the whole height; the side column (selection settings, assistant) stays beside it. */
const DOCKED = /^\/studio\/[^/]+/;

const WIDE = "(min-width: 1024px)";
const subscribeWide = (l: () => void) => {
  const m = window.matchMedia(WIDE);
  m.addEventListener("change", l);
  return () => m.removeEventListener("change", l);
};
/** True on screens wide enough for the side column to sit beside the page. */
function useWide() {
  return useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches, () => true);
}

/**
 * The frame around every page: the home screen's chat box on every other page, docked at the
 * bottom (behind a ✨ button in canvas and image editors), with the details and assistant column
 * sliding in from the right. The video studio has no chat box: the column stays beside the editor
 * and holds a selected sound's, overlay's or transition's settings above the assistant. Home has its own chat box and column (deck.tsx).
 */
export function StudioChat({ data, children }: { data: ChatData; children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const wide = useWide();
  const a = useAssistant(true);
  const [side, setSide] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [summary, setSummary] = useState<ChatSummary | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const noteId = useRef(0);
  const docked = DOCKED.test(path);
  const sideWidth = useSideWidth(docked ? 300 : 320);

  const onNote = useCallback((text: string, icon: IconName) => {
    noteId.current += 1;
    const id = noteId.current;
    setNotes((n) => [{ id, text, icon }, ...n].slice(0, 6));
  }, []);

  if (path === "/") return <main className="flex min-w-0 flex-1">{children}</main>;
  const editor = EDITOR.test(path);
  const open = !editor || expanded;
  // In the studio on a wide screen the column is part of the page, so its button isn't needed.
  const pinned = docked && wide;

  const roundBtn = "flex size-9 items-center justify-center rounded-full border border-line bg-surface-2/90 shadow-float backdrop-blur";
  const box = (
    <div className="flex w-full max-w-[568px] items-end gap-1.5">
      <div className="min-w-0 flex-1">
        <ChatBox
          data={data}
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
          <button type="button" aria-label="Hide the chat box" data-tip="Hide" data-tip-pos="end" onClick={() => setExpanded(false)} className={cn(roundBtn, "relative text-ink-muted hover:text-ink")}>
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
          className={cn(roundBtn, "relative", side ? "text-brand-mist" : "text-ink-muted hover:text-ink")}
        >
          <Icon name="layers" className="size-4" />
          {a.busy && <span className="absolute top-1 right-1 size-2 animate-pulse rounded-full bg-brand-mist" />}
        </button>
      </div>
    </div>
  );

  const column = <SideColumn a={a} summary={summary} notes={notes} onNote={onNote} slot={docked} />;
  const overlay = side && !pinned && (
    <aside aria-label="Details and assistant" style={{ width: `min(${sideWidth}px, 88vw)` }} className="fixed inset-y-0 right-0 z-50 flex flex-col border-l border-line bg-surface-1/95 shadow-float backdrop-blur-xl">
      <SideResizer width={sideWidth} />
      <div className="flex justify-end p-1.5">
        <button type="button" aria-label="Close" onClick={() => setSide(false)} className="flex size-8 items-center justify-center rounded-full text-ink-muted hover:bg-white/8">
          <Icon name="x" className="size-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1">{column}</div>
    </aside>
  );

  if (docked) {
    return (
      <>
        <main className="relative h-dvh min-w-0 flex-1">
          <div className="h-full overflow-y-auto p-(--space-page) pt-14 md:px-6 lg:pt-6">{children}</div>
          {!pinned && (
            <button
              type="button"
              aria-label="Details and assistant"
              aria-expanded={side}
              data-tip="Details and assistant"
              data-tip-pos="end"
              onClick={() => setSide(true)}
              className={cn(roundBtn, "absolute top-2.5 right-2.5 z-30 text-brand-mist")}
            >
              <Icon name="layers" className="size-4" />
              {a.busy && <span className="absolute top-1 right-1 size-2 animate-pulse rounded-full bg-brand-mist" />}
            </button>
          )}
        </main>
        {pinned && (
          <aside aria-label="Details and assistant" style={{ width: sideWidth }} className="relative h-dvh shrink-0 border-l border-line bg-surface-1/60">
            <SideResizer width={sideWidth} />
            {column}
          </aside>
        )}
        {overlay}
      </>
    );
  }

  return (
    <main className="flex min-w-0 flex-1 flex-col p-(--space-page) pt-14 pb-3 md:px-8 md:pt-8">
      <div className="mx-auto w-full max-w-6xl flex-1">{children}</div>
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
      {overlay}
    </main>
  );
}
