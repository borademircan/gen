"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Icon, cn, type IconName } from "@/components/ui";
import { useAssistant } from "../assistant";
import { ChatBox } from "./chat-box";
import { SideColumn, SideResizer, useSideWidth, type Note } from "./side-column";
import type { ChatData } from "./types";

/** Pages with no generation box: the chat stays beside them, and opens the last one started there. */
const CHAT_PAGE = /^\/(characters|avatars|studio|canvas|apps)(\/|$)/;
/** The video studio's editor and a board fill the whole height; the other pages scroll. */
const FULL = /^\/(studio|canvas)\/[^/]+/;
/** The image editor, where a docked generation box would cover the work: it waits behind a button there. */
const EDITOR = /^\/edit\/[^/]+|^\/library\/[^/]+\/edit/;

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
 * The frame around every page. Characters, avatars, the video studio, canvas and apps have the
 * assistant's column beside them (behind a button on narrow screens). Other pages have the home
 * screen's generation box docked at the bottom (behind a ✨ button in image editors), with the
 * column sliding in from the right. Home has its own box and column (deck.tsx).
 */
export function StudioChat({ data, children }: { data: ChatData; children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const wide = useWide();
  const docked = CHAT_PAGE.test(path);
  const a = useAssistant(true, { path, ownChat: docked });
  const [side, setSide] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [notes, setNotes] = useState<Note[]>([]);
  const noteId = useRef(0);
  const sideWidth = useSideWidth(docked ? 300 : 320);

  const onNote = useCallback((text: string, icon: IconName) => {
    noteId.current += 1;
    const id = noteId.current;
    setNotes((n) => [{ id, text, icon }, ...n].slice(0, 6));
  }, []);

  if (path === "/") return <main className="flex min-w-0 flex-1">{children}</main>;
  const editor = EDITOR.test(path);
  const open = !editor || expanded;
  // On a wide screen the column is part of these pages, so its button isn't needed.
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
          aria-label={side ? "Hide the assistant" : "Assistant"}
          aria-expanded={side}
          data-tip={side ? "Hide the assistant" : "Assistant"}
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

  const column = <SideColumn a={a} notes={notes} onNote={onNote} />;
  const overlay = side && !pinned && (
    <aside aria-label="Assistant" style={{ width: `min(${sideWidth}px, 88vw)` }} className="fixed inset-y-0 right-0 z-50 flex flex-col border-l border-line bg-surface-1/95 shadow-float backdrop-blur-xl">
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
    const full = FULL.test(path);
    return (
      <>
        <main className={cn("min-w-0 flex-1", full ? "h-dvh" : "p-(--space-page) pt-14 pb-10 md:px-8 lg:pt-8")}>
          <div className={full ? "h-full overflow-y-auto p-(--space-page) pt-14 md:px-6 lg:pt-6" : "mx-auto w-full max-w-6xl"}>{children}</div>
          {!pinned && (
            <button
              type="button"
              aria-label="Assistant"
              aria-expanded={side}
              data-tip="Assistant"
              data-tip-pos="end"
              onClick={() => setSide(true)}
              className={cn(roundBtn, "fixed top-2.5 right-2.5 z-30 text-brand-mist")}
            >
              <Icon name="layers" className="size-4" />
              {a.busy && <span className="absolute top-1 right-1 size-2 animate-pulse rounded-full bg-brand-mist" />}
            </button>
          )}
        </main>
        {pinned && (
          <aside aria-label="Assistant" style={{ width: sideWidth }} className="sticky top-0 h-dvh shrink-0 self-start border-l border-line bg-surface-1/60">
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
