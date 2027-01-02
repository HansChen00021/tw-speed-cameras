// 把網頁存在手機裡，沒網路也能打開。測速點由 app.js 自己存，檢查過才換。
const VERSION = "shell-e65a853ad2";
const VOICE = ["start", "green", "fixed", "section", "mobile", "tech", "light", "noise", "air", "weigh", "park", "litter", "bike", "rail", "hov", "truck", "tax", "maybe", "over", "lost", "passed", "passzone", "avg", "zoneend", "slow", "quick", "ahead", "k1", "k2", "k3", "k4", "crash", "debris", "stuck", "works", "fog", "jam", "shoulder", "ban", "other",
  ...[0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000].map((n) => `d${n}`),
  ...[20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 100, 110, 120].map((n) => `l${n}`),
  ...[40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150].map((n) => `s${n}`)];
const FILES = ["./", "early.js", "app.js", "engine.js", "lights.js", "freeway.js", "styles.js", "voice.js", "drive.js", "road.js", "manifest.webmanifest", "map.html", "map.js", "marks.js", "atlas.js", "lib/leaflet.js", "lib/leaflet.css", "icons/180.png", "icons/192.png",
  ...["sky", "trees", "tile", "day", "night", "glow", "sweep", "town"].map((f) => `tesla/${f}.webp`),
  ...["overpass-black", "overpass-bold", "saira", "saira-wide", "segment", "montserrat", "oxanium", "anton", "noto-serif", "barlow-condensed"].map((f) => `fonts/${f}.woff2`), ...VOICE.map((v) => `voice/${v}.mp3`)];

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
  if (e.request.method !== "GET" || url.origin !== location.origin || /\/(cameras\.csv|cameras-osm\.csv|map-only\.csv|crossings-osm\.csv|others\.csv|roads\.json|signals\.json|freeway\.json|hov\.json)$/.test(url.pathname)) return;
  const home = new URL("./", self.registration.scope);
  const page = e.request.mode === "navigate" && [home.pathname, home.pathname + "index.html"].includes(url.pathname);
  e.respondWith(caches.open(VERSION)
    .then((c) => c.match(page ? home.href : e.request, { ignoreSearch: true }))
    .then((r) => r || fetch(e.request)));
});
