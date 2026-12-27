// SelectYourClinic Security-First PWA Service Worker
// Strictly caches ONLY public static brand assets — NEVER caches /api/*, /vault, /matches, or /admin.
const CACHE_NAME = "syc-static-v1";
const STATIC_ASSETS = [
  "/manifest.webmanifest",
  "/favicon.svg",
  "/icon-192.png",
  "/icon-512.png",
  "/brand/logo-light.svg",
  "/brand/logo-dark.svg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(STATIC_ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache API, SSE, auth, or private medical/admin pages
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/health/") ||
    url.pathname.startsWith("/admin") ||
    url.pathname.startsWith("/vault") ||
    url.pathname.startsWith("/matches") ||
    url.pathname.startsWith("/clinic-portal") ||
    url.pathname.startsWith("/guide-portal") ||
    url.pathname.startsWith("/settings") ||
    url.pathname.startsWith("/mfa")
  ) {
    return;
  }

  // Cache-first only for immutable public brand & static icons
  if (
    url.pathname.startsWith("/brand/") ||
    url.pathname.startsWith("/public-media/") ||
    url.pathname === "/manifest.webmanifest" ||
    url.pathname === "/favicon.svg" ||
    url.pathname === "/icon-192.png" ||
    url.pathname === "/icon-512.png"
  ) {
    event.respondWith(
      caches.match(req).then(
        (cached) =>
          cached ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
            }
            return res;
          }),
      ),
    );
  }
});
