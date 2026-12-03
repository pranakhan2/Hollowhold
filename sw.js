// Service worker: lets the installed game start offline. Network first, so a new version shows up on the next
// load whenever there is a connection; the cache is only the fallback. Bump VERSION to drop old caches.
const VERSION = 'hollowhold-v1';
const CORE = ['./', 'index.html', 'manifest.webmanifest', 'src/main.js', 'src/start.js', 'icons/icon-192.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Every same-origin file the game loads (modules, config, icons) is cached as it is fetched, so after one full
// online visit the whole game works offline. Other sites (the web font) are left alone.
// Requests go out with cache: 'no-cache', so the browser always checks the server for a newer copy (cheaply: an
// unchanged file comes back as 304). Otherwise, for a while after a deploy, its HTTP cache could hand the game a mix
// of old and new files, such as new code with old settings.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(fetch(req, { cache: 'no-cache' }).then(res => {
    if (res.status === 200) { const copy = res.clone(); e.waitUntil(caches.open(VERSION).then(c => c.put(req, copy))); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true })
    .then(hit => hit || (req.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});
