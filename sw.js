/* Service worker: makes the site installable and lets the page itself open offline.
 * Network first for this site's own files, so a new deploy shows up at once; the cache is only a
 * fallback. Weather data (Open-Meteo, another origin) is never intercepted or cached here. */
const CACHE = 'shell-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim())
));

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(req);
      if (res.ok) {
        // Pages are stored under one key, so any ?tab=…&lat=… address opens offline.
        const key = req.mode === 'navigate' ? new Request(new URL('./', self.location).href) : req;
        cache.put(key, res.clone());
      }
      return res;
    } catch (err) {
      const hit = req.mode === 'navigate'
        ? await cache.match(new URL('./', self.location).href)
        : await cache.match(req);
      if (hit) return hit;
      throw err;
    }
  })());
});
