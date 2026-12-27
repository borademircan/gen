"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChatPanelContext } from "@/components/chat-toggle";
import { OPEN_CHAT } from "@/lib/notifications-shared";
import { useChatPresence } from "../use-chat-presence";
import { Button, Icon, IconButton, cn, type IconName } from "@/components/ui";
import { useAssistant } from "../assistant";
import { ChatBox } from "./chat-box";
import { SideColumn, SideResizer, useSideWidth, useWide, type Note } from "./side-column";
import type { ChatData } from "./types";

/** Pages with no generation box: the chat stays beside them. */
const CHAT_PAGE = /^\/(characters|avatars|studio|canvas|apps|designs)(\/|$)/;
/** The video studio's editor and a board fill the whole height; the other pages scroll. */
const FULL = /^\/(studio|canvas|designs)\/[^/]+/;
/** The image editor, where a docked generation box would cover the work: it waits behind a button there. */
const EDITOR = /^\/edit\/[^/]+|^\/library\/[^/]+\/edit/;

/**
 * The frame around every page. Characters, avatars, the video studio, canvas and apps have the
 * assistant's column beside them (over them on narrow screens). Other pages have the home screen's
 * generation box behind a Generate button at the bottom (a round button in image editors), with the column sliding
 * in from the right. Home has its own box and column (deck.tsx). The chat closes from its own
 * header and opens from the page's row of icon buttons, or a floating button where there's none.
 */
export function StudioChat({ data, children }: { data: ChatData; children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const wide = useWide();
  const docked = CHAT_PAGE.test(path);
  // One chat everywhere: changing page keeps the chat you have open (Home shares it too).
  const a = useAssistant(true, { path, ownChat: false });
  // Beside the page on every wide screen (open unless you close it), so it never covers the page;
  // over it only on narrow screens, where there's no room beside (closed until you open it).
  const pinned = wide;
  const [beside, setBeside] = useState(true);
  const [over, setOver] = useState(false);
  const chatOpen = pinned ? beside : over;
  /** How many headers on the page show the button that opens the chat. */
  const [headers, setHeaders] = useState(0);
  const inHeader = useCallback(() => {
    setHeaders((n) => n + 1);
    return () => setHeaders((n) => n - 1);
  }, []);
  const toggle = useCallback(() => (pinned ? setBeside : setOver)((o) => !o), [pinned]);
  const panel = useMemo(() => ({ open: chatOpen, busy: a.busy, toggle, inHeader }), [chatOpen, a.busy, toggle, inHeader]);
  // Home shows its own chat (deck.tsx says when it's on screen there).
  useChatPresence(a.session?.id, chatOpen && path !== "/");
  const [expanded, setExpanded] = useState(false);
  const [notes, setNotes] = useState<Note[]>([]);
  const noteId = useRef(0);
  const sideWidth = useSideWidth(docked ? 300 : 320);

  // A link with ?chat=<id> (a chat notification): open the chat column on that chat, then drop it from the address.
  useEffect(() => {
    const url = new URL(window.location.href);
    const id = url.searchParams.get("chat");
    if (!id) return;
    url.searchParams.delete("chat");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    // After this render's listeners (below, and the chat's own) are in place.
    const t = setTimeout(() => window.dispatchEvent(new CustomEvent(OPEN_CHAT, { detail: id })), 0);
    return () => clearTimeout(t);
  }, [path]);
  // Opening a chat from a notification also opens the chat column.
  useEffect(() => {
    const open = () => (pinned ? setBeside : setOver)(true);
    window.addEventListener(OPEN_CHAT, open);
    return () => window.removeEventListener(OPEN_CHAT, open);
  }, [pinned]);

  const onNote = useCallback((text: string, icon: IconName) => {
    noteId.current += 1;
    const id = noteId.current;
    setNotes((n) => [{ id, text, icon }, ...n].slice(0, 6));
  }, []);

  if (path === "/")
    return (
      <ChatPanelContext value={panel}>
        <main className="flex min-w-0 flex-1">{children}</main>
      </ChatPanelContext>
    );
  const editor = EDITOR.test(path);
  // Like Home: the box opens from a button and hides again (arrow or Esc), keeping what was typed.
  const open = expanded;

  const roundBtn = "flex size-9 items-center justify-center rounded-full border border-line bg-surface-2/90 shadow-float backdrop-blur";
  const box = (
    <div
      className="flex w-full max-w-[568px] items-end gap-1.5"
      onKeyDown={(e) => {
        // Only from the box itself: its menus are drawn elsewhere and close on their own Escape.
        if (e.key === "Escape" && e.currentTarget.contains(e.target as Node)) setExpanded(false);
      }}
    >
      <div className="flex min-w-0 flex-1 flex-col">
        {!editor && <IconButton icon="chevronDown" label="Hide (Esc)" tip="top" variant="glass" size="sm" onClick={() => setExpanded(false)} className="mb-1.5 self-end" />}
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
      {editor && (
        <button type="button" aria-label="Hide the generation box" data-tip="Hide" data-tip-pos="end" onClick={() => setExpanded(false)} className={cn(roundBtn, "relative text-ink-muted hover:text-ink")}>
          <Icon name="x" className="size-4" />
        </button>
      )}
    </div>
  );

  const column = <SideColumn a={a} notes={notes} onNote={onNote} onClose={toggle} />;
  const besideColumn = pinned && chatOpen && (
    <aside aria-label="Assistant" style={{ width: sideWidth }} className="sticky top-0 hidden h-dvh shrink-0 self-start lg:block border-l border-line bg-surface-1/60">
      <SideResizer width={sideWidth} />
      {column}
    </aside>
  );
  const overlay = chatOpen && !pinned && (
    <aside aria-label="Assistant" style={{ width: `min(${sideWidth}px, 88vw)` }} className="fixed inset-y-0 right-0 z-50 flex flex-col border-l border-line bg-surface-1/95 shadow-float backdrop-blur-xl">
      <SideResizer width={sideWidth} />
      <div className="min-h-0 flex-1">{column}</div>
    </aside>
  );

  const floating = !chatOpen && !headers && (
    <button type="button" aria-label="Open the chat" aria-expanded={false} data-tip="Open the chat" data-tip-pos="end" onClick={toggle} className={cn(roundBtn, "fixed top-2.5 right-2.5 z-30 text-brand-mist")}>
      <Icon name="sparkles" className="size-4" />
      {a.busy && <span className="absolute top-1 right-1 size-2 animate-pulse rounded-full bg-brand-mist" />}
    </button>
  );

  if (docked) {
    const full = FULL.test(path);
    return (
      <ChatPanelContext value={panel}>
        <main className={cn("min-w-0 flex-1", full ? "h-dvh" : "p-(--space-page) pt-14 pb-10 md:px-8 lg:pt-8")}>
          <div className={full ? "h-full overflow-y-auto p-(--space-page) pt-14 md:px-6 lg:pt-6" : "mx-auto w-full max-w-6xl"}>{children}</div>
        </main>
        {besideColumn}
        {floating}
        {overlay}
      </ChatPanelContext>
    );
  }

  return (
    <ChatPanelContext value={panel}>
      <main className="flex min-w-0 flex-1 flex-col p-(--space-page) pt-14 pb-3 md:px-8 md:pt-8">
        <div className="mx-auto w-full max-w-6xl flex-1">{children}</div>
        {open &&
          (editor ? (
            <div className="pointer-events-none fixed left-0 bottom-3 z-40 flex justify-center px-2" style={{ right: besideColumn ? sideWidth : 0 }}>
              <div className="pointer-events-auto flex w-full justify-center">{box}</div>
            </div>
          ) : (
            <div className="pointer-events-none sticky bottom-3 z-30 mt-8 flex justify-center">
              <div className="pointer-events-auto flex w-full justify-center">{box}</div>
            </div>
          ))}
        {!open && !editor && (
          <div className="pointer-events-none sticky bottom-3 z-30 mt-8 flex justify-center">
            <Button variant="primary" size="lg" icon="sparkles" onClick={() => setExpanded(true)} className="pointer-events-auto shadow-float">
              Generate
            </Button>
          </div>
        )}
        {!open && editor && (
          <button
            type="button"
            aria-label="Open the generation box"
            data-tip="Make something"
            data-tip-pos="end"
            onClick={() => setExpanded(true)}
            className="fixed right-4 bottom-4 z-40 flex size-11 items-center justify-center rounded-full border border-line-strong bg-surface-2/95 text-brand-mist shadow-float backdrop-blur"
          >
            <Icon name="wand" className="size-5" />
          </button>
        )}
        {floating}
        {overlay}
      </main>
      {besideColumn}
    </ChatPanelContext>
  );
}
