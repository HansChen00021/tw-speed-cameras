// 把網頁存在手機裡，沒網路也能打開。測速點由 app.js 自己存，檢查過才換。
const VERSION = "shell-62f2791dbc";
const FILES = ["./", "app.js", "engine.js", "manifest.webmanifest", "icons/180.png", "icons/192.png",
  "fonts/overpass-black.woff2", "fonts/overpass-bold.woff2"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION)
    .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((all) => Promise.all(all.filter((k) => k.startsWith("shell-") && k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.endsWith("/cameras.csv")) return;
  const home = new URL("./", self.registration.scope);
  const page = e.request.mode === "navigate" && [home.pathname, home.pathname + "index.html"].includes(url.pathname);
  e.respondWith(caches.open(VERSION)
    .then((c) => c.match(page ? home.href : e.request, { ignoreSearch: true }))
    .then((r) => r || fetch(e.request)));
});
