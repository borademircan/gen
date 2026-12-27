// Which chats are open on someone's screen right now: the page says so every 20 seconds while a
// chat is showing (and the tab is visible), and when it stops showing. A reply that finishes in a
// chat being looked at needs no notification. Kept in the app's memory (one app process): after a
// restart it's empty for a moment, which only means one notification too many.

const SEEN_FOR_MS = 45_000;
const store = globalThis as unknown as { __genChatViews?: Map<string, number> };
const views = (store.__genChatViews ??= new Map<string, number>());

export function setChatViewing(sessionId: string, viewing: boolean) {
  if (viewing) views.set(sessionId, Date.now());
  else views.delete(sessionId);
  // Old entries go now and then.
  if (views.size > 200) for (const [id, at] of views) if (Date.now() - at > SEEN_FOR_MS) views.delete(id);
}

export function isChatViewed(sessionId: string): boolean {
  const at = views.get(sessionId);
  return at !== undefined && Date.now() - at < SEEN_FOR_MS;
}
