// 서비스 워커: 홈 화면 앱으로 설치할 수 있게 하고, 연결이 없을 때 마지막으로 본 내용을 보여 준다.
// 항상 네트워크를 먼저 쓰므로 배포한 내용은 바로 보인다. 저장본은 연결이 없거나 아주 느릴 때만 쓴다.
// 지도 배경(카카오·CARTO)은 다른 사이트의 것이라 저장하지 않는다.
const CACHE = "app-v1";
const TRADES = "trades-v1";      // 단지별 거래 파일(data/cx): 최근에 본 것만
const TRADES_MAX = 60;
const SLOW_MS = 6000;
const SHELL = [
  "index.html", "analysis.html", "subscriptions.html", "manifest.webmanifest",
  "style.css", "analysis.css", "subscriptions.css",
  "pwa.js", "config.js", "mapview.js", "app.js", "analysis.js", "forecast.js", "tabs.js",
  "subscriptions-core.js", "subscriptions-map.js", "subscriptions.js",
  "vendor/d3.min.js", "vendor/leaflet/leaflet.js", "vendor/leaflet/leaflet.css", "icons/icon-192.png",
  "data/seoul.json", "data/seoul_gu.json", "data/analysis.json", "data/forecast.json",
  "data/subscriptions.json", "data/subscription_places.json", "data/subscription_geo.json",
  "data/subscription_rates.json",
];

self.addEventListener("install", (ev) => {
  // 하나를 못 받아도 설치는 한다. 빠진 것은 그 페이지를 열 때 저장된다
  ev.waitUntil(caches.open(CACHE).then((c) => Promise.allSettled(SHELL.map((u) => c.add(new Request(u, { cache: "no-cache" })))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", (ev) => {
  ev.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => /^(app|trades)-/.test(k) && k !== CACHE && k !== TRADES).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function save(req, res) {
  const trade = req.url.includes("/data/cx/");
  const c = await caches.open(trade ? TRADES : CACHE);
  await c.put(req, res);
  if (!trade) return;
  const keys = await c.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - TRADES_MAX)).map((k) => c.delete(k)));
}

async function respond(ev) {
  const req = ev.request;
  const cached = async () => (await caches.match(req, { ignoreSearch: true }))
    ?? (req.mode === "navigate" && new URL(req.url).pathname.endsWith("/") ? caches.match("index.html") : undefined);
  const net = fetch(req).then((res) => {
    if (res.status === 200) ev.waitUntil(save(req, res.clone()).catch(() => { /* 저장 공간 부족 등 */ }));
    return res;
  });
  let timer;
  const slow = new Promise((ok) => { timer = setTimeout(ok, SLOW_MS); });
  try {
    const first = await Promise.race([net, slow]);
    return first ?? (await cached()) ?? (await net);
  } catch (e) {
    const hit = await cached();
    if (hit) return hit;
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener("fetch", (ev) => {
  if (ev.request.method !== "GET" || !ev.request.url.startsWith(self.registration.scope)) return;
  ev.respondWith(respond(ev));
});
