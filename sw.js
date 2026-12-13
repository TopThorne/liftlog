// Offline support: cache the app's own files. Never touches user data, never calls other sites.
const VERSION = "liftlog-v0.3.0";
const FILES = [
  "./", "index.html", "manifest.webmanifest",
  "src/ui/app.js", "src/ui/chart.js", "src/ui/styles.css",
  "src/engine/load.js", "src/engine/e1rm.js", "src/engine/rx.js", "src/engine/program.js", "src/engine/starter.js", "src/engine/edit.js", "src/engine/library.js",
  "src/store/db.js", "src/store/state.js",
  "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Cache first, then network for our own origin only; update the cache in the background.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  e.respondWith(caches.open(VERSION).then(async (cache) => {
    const hit = await cache.match(e.request, { ignoreSearch: true });
    const net = fetch(e.request).then((res) => { if (res.ok) cache.put(e.request, res.clone()); return res; }).catch(() => null);
    return hit || (await net) || new Response("Offline", { status: 503 });
  }));
});
