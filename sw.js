/* Offline survival, without a stale app shell.
 *
 * Every same-origin GET is network-first with cache disabled on the request, so
 * an online visitor always gets the deploy that is live right now. The cache is
 * only read when the network itself fails, and a new deploy takes over on the
 * next visit (skipWaiting + clients.claim + old caches deleted on activate).
 */

const CACHE = "lifebridge-v5";
const SHELL = [
  "/",
  "/index.html",
  "/assets/app.css",
  "/assets/app.js",
  "/assets/store.js",
  "/assets/share.js",
  "/assets/fonts/archivo-600.woff2",
  "/assets/fonts/source-sans-3-400.woff2",
  "/assets/fonts/source-sans-3-600.woff2"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => Promise.all(SHELL.map((url) => cache.add(url).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  event.respondWith(
    fetch(request, { cache: "no-store" })
      .then((response) => {
        if (response && response.ok && response.type === "basic") {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request, { ignoreSearch: true });
        if (cached) {
          self.clients.matchAll({ includeUncontrolled: true }).then((clients) => {
            clients.forEach((client) => client.postMessage({ type: "offline" }));
          }).catch(() => {});
          return cached;
        }
        if (request.mode === "navigate") {
          const shell = await caches.match("/index.html");
          if (shell) return shell;
        }
        return Response.error();
      })
  );
});
