// Lets the installed app open without a connection. The network always wins, so
// a new version shows up on the next load. GitHub's answers never come here.
const CACHE = "mergeday-shell";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin) return;
  // Setup links carry a username in the query, so pages are stored without it.
  const key = url.origin + url.pathname;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(request);
      if (response.ok) event.waitUntil(cache.put(key, response.clone()));
      return response;
    } catch {
      return (await cache.match(key)) || Response.error();
    }
  })());
});
