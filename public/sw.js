// Gen's service worker: only shows notifications and opens the page one is about when it's clicked.
// It caches nothing and doesn't touch requests, so the app always loads fresh from the server.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      // Reuse a Gen tab if there is one: bring it forward and take it to the page.
      const tab = open.find((c) => new URL(c.url).origin === self.location.origin);
      if (tab) {
        await tab.focus();
        if ("navigate" in tab) await tab.navigate(url).catch(() => tab.postMessage({ type: "open", url }));
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
