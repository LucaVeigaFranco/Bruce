importScripts('version.js');
const CACHE = 'bruce-' + self.BRUCE_VERSION;
self.addEventListener('install', e => {
  // cache:'reload' skips the browser's HTTP cache, so a new version never precaches stale files
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(self.BRUCE_FILES.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('bruce-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || r.cache === 'reload' || new URL(r.url).origin !== location.origin) return;
  e.respondWith(caches.match(r, { ignoreSearch: true }).then(hit => hit ||
    fetch(r).catch(() => (r.mode === 'navigate' ? caches.match('./') : Response.error()))));
});
