"use strict";
/* Study Time Tracker - service worker
   To publish an update: change CACHE_VERSION (v1 -> v2), then push to GitHub. */
const CACHE_VERSION = "v9";
const CACHE_NAME = "study-tracker-" + CACHE_VERSION;
const CORE_FILES = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png"
];

// Install: download every core file (cache: "reload" skips the browser's old copy)
self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(CORE_FILES.map(url => new Request(url, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

// Activate: delete caches from older versions
self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys
        .filter(k => k.startsWith("study-tracker-") && k !== CACHE_NAME)
        .map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Fetch: answer from cache first (works offline), refresh the cache in the background
self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;        // never cache other websites

  event.respondWith(
    caches.open(CACHE_NAME).then(cache =>
      cache.match(req, { ignoreSearch: true }).then(cached => {
        const network = fetch(req).then(res => {
          if (res && res.ok) cache.put(req, res.clone());
          return res;
        }).catch(() => null);

        if (cached) {                                      // offline or online: show cached at once
          event.waitUntil(network);
          return cached;
        }
        return network.then(res => res || (req.mode === "navigate" ? cache.match("./index.html") : Response.error()));
      })
    )
  );
});








