"use client";

import { createContext, useContext, useLayoutEffect } from "react";
import { IconButton } from "./ui/button";

/**
 * The chat's one open/close state. While it's open, the button that closes it is in the chat itself.
 * While it's closed, a header with icon buttons shows ChatToggle; on pages without one, the frame
 * (studio-chat.tsx) floats a button instead.
 */
export type ChatPanel = {
  open: boolean;
  busy: boolean;
  toggle: () => void;
  /** A header that shows the button registers here, so the floating one stays away. Returns the undo. */
  inHeader: () => () => void;
};
export const ChatPanelContext = createContext<ChatPanel | null>(null);

/** Opens the chat, in a header's row of icon buttons. Nothing while the chat is open. */
export function ChatToggle({ variant, size, busy }: { variant?: "ghost"; size?: "sm"; /** A reply is arriving, when the page keeps its own chat (Home). */ busy?: boolean }) {
  const panel = useContext(ChatPanelContext);
  const inHeader = panel?.inHeader;
  useLayoutEffect(() => inHeader?.(), [inHeader]);
  if (!panel || panel.open) return null;
  return (
    <span className="relative inline-flex">
      <IconButton icon="sparkles" label="Open the chat" tip="end" variant={variant} size={size} aria-expanded={false} onClick={panel.toggle} />
      {(busy ?? panel.busy) && <span className="pointer-events-none absolute top-0.5 right-0.5 size-2 animate-pulse rounded-full bg-brand-mist" />}
    </span>
  );
}
