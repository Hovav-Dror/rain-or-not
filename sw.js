/* Service worker: makes the site installable and lets the page itself open offline.
 * Network first for this site's own files, so a new deploy shows up at once; the cache is only a
 * fallback. Weather data (Open-Meteo, another origin) is never intercepted or cached here.
 * One cache entry per file: the query string is dropped from the key, so the ?v=<commit> of each deploy
 * replaces the previous copy instead of adding one, and the page itself is one entry for any ?tab=…&lat=….
 * version.json (fetched with a new ?t= on every update check) is never cached. */
const CACHE = 'shell-v2';   // v1 kept every ?v= and ?t= address; activate deletes it

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim())
));

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/version.json')) return;   // update check: always the network, never stored
  const key = req.mode === 'navigate' ? new URL('./', self.location).href : url.origin + url.pathname;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(req);
      if (res.ok) cache.put(key, res.clone());
      return res;
    } catch (err) {
      const hit = await cache.match(key);
      if (hit) return hit;
      throw err;
    }
  })());
});
