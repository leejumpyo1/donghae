// Offline cache for the Donghae error code guide.
// Bump VERSION on every deploy so phones pick up the new page.
const VERSION = "dh-codes-v60";
const CORE = ["./", "./index.html", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  // Orders API: always live, never cached.
  if (new URL(req.url).pathname.startsWith("/api/")) return;
  // Page: network first, so updates arrive when online; cache when offline.
  if (req.mode === "navigate") {
    // Only the main page is kept for offline use; other pages (the invoice page in its frame) are always live.
    const p = new URL(req.url).pathname;
    if (p !== "/" && p !== "/index.html") return;
    e.respondWith(
      fetch(req)
        .then(res => { const copy = res.clone(); caches.open(VERSION).then(c => c.put("./index.html", copy)); return res; })
        .catch(() => caches.match("./index.html"))
    );
    return;
  }
  if (new URL(req.url).pathname.startsWith("/invoice")) return;
  // Everything else (icons, Google Fonts): cache first, then network.
  e.respondWith(
    caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok || res.type === "opaque") { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
      return res;
    }))
  );
});
