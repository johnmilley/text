/**
 * Service worker for the installed PWA: cache-first for the app shell
 * (same-origin GET requests — the hashed build assets never change under a
 * URL), network passthrough for everything else (Dropbox). A new deploy
 * changes asset URLs, so stale HTML is the only risk: the shell HTML itself
 * is served network-first, falling back to the cached copy when offline or
 * when the network takes longer than PATIENCE_MS. A deploy missed that way
 * shows up on the next launch.
 */

const CACHE = "text-shell-v1";
const PATIENCE_MS = 800;

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin) return;

  const isShellDoc = event.request.mode === "navigate";
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      if (isShellDoc) {
        const network = fetch(event.request).then((fresh) => {
          if (fresh.ok) void cache.put(event.request, fresh.clone());
          return fresh;
        });
        const hit = await cache.match(event.request);
        if (!hit) return network;
        event.waitUntil(network.catch(() => {})); // update the copy either way
        const slow = new Promise((resolve) => setTimeout(() => resolve(hit), PATIENCE_MS));
        return Promise.race([network.catch(() => hit), slow]);
      }
      const hit = await cache.match(event.request);
      if (hit) return hit;
      const fresh = await fetch(event.request);
      if (fresh.ok) void cache.put(event.request, fresh.clone());
      return fresh;
    })(),
  );
});
