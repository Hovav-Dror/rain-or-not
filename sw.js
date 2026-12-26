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
  if (url.pathname.includes('/ims/history/')) return; // avoid keeping every station in Cache Storage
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

/* Watched windows (see js/watch.js): check each one against the five models and notify when the verdict level
 * changes. Runs when a page asks (every visit) and on Periodic Background Sync (installed app, Chrome/Android). */
const MODELS = ['ecmwf_ifs', 'gfs_seamless', 'icon_seamless', 'gem_seamless', 'meteofrance_seamless'];
const LEVEL_HE = ['יבש', 'כנראה יבש', 'לא ודאי', 'כנראה גשם', 'גשם'];
const level = (wet, n) => { if (!n) return null; const r = wet / n; return r === 0 ? 0 : r < 0.34 ? 1 : r < 0.67 ? 2 : r < 1 ? 3 : 4; };
const idb = () => new Promise((res, rej) => {
  const r = indexedDB.open('rn', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
const kv = async (key, val) => {
  const db = await idb();
  return new Promise((res, rej) => {
    const t = db.transaction('kv', val === undefined ? 'readonly' : 'readwrite');
    const q = val === undefined ? t.objectStore('kv').get(key) : t.objectStore('kv').put(val, key);
    t.oncomplete = () => res(q.result); t.onerror = () => rej(t.error);
  });
};
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const nextDay = d => new Date(Date.parse(d + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);
const ddmm = d => d.slice(8, 10) + '.' + d.slice(5, 7);
const hh = h => String(h).padStart(2, '0') + ':00';

let checking = null;
async function checkWatch() {
  const st = await kv('watch').catch(() => null);
  if (!st || !st.list || !st.list.length) return;
  const thr = st.thr || 0.5, t0 = today();
  const list = st.list.filter(w => w.date >= t0);
  for (const w of list) {
    const u = 'https://api.open-meteo.com/v1/forecast?latitude=' + w.loc.lat.toFixed(4) + '&longitude=' + w.loc.lon.toFixed(4) +
      '&timezone=Asia%2FJerusalem&hourly=precipitation&forecast_days=16&models=' + MODELS.join(',');
    let j;
    try { const r = await fetch(u); if (!r.ok) continue; j = await r.json(); } catch (e) { continue; }
    const idx = new Map(j.hourly.time.map((t, i) => [t, i]));
    // precipitation is stamped at the end of the hour it covers: the hour h..h+1 is read at h+1
    const at = h => { const d = h >= 24 ? nextDay(w.date) : w.date; return idx.get(d + 'T' + hh(h % 24)); };
    let wet = 0, n = 0;
    for (const m of MODELS) {
      const a = j.hourly['precipitation_' + m]; if (!a) continue;
      let tot = 0, ok = true;
      for (let h = w.from; h < w.to; h++) { const i = at(h + 1); const v = i == null ? null : a[i]; if (v == null) { ok = false; break; } tot += v; }
      if (!ok) continue;
      n++; if (tot >= thr) wet++;
    }
    if (!n) continue;
    const was = w.wet == null ? null : level(w.wet, w.n), now = level(wet, n);
    if (was != null && now !== was && self.Notification && Notification.permission === 'granted') {
      const q = new URLSearchParams({ tab: 'forecast', lat: w.loc.lat.toFixed(4), lon: w.loc.lon.toFixed(4), name: w.loc.name, w: `${w.date}_${w.from}_${w.to}` });
      if (w.loc.region) q.set('region', w.loc.region);
      await self.registration.showNotification(`${w.loc.name}: עכשיו ״${LEVEL_HE[now]}״`, {
        body: `${ddmm(w.date)} ${hh(w.from)}–${hh(w.to)}: ${wet} מתוך ${n} מודלים צופים גשם (קודם: ״${LEVEL_HE[was]}״)`,
        tag: w.key, icon: 'icons/icon-192.png', lang: 'he', dir: 'rtl', data: { url: './?' + q.toString() }
      });
    }
    w.wet = wet; w.n = n; w.at = Date.now();
  }
  await kv('watch', { list, thr }).catch(() => {});
}
const runCheck = () => checking || (checking = checkWatch().finally(() => { checking = null; }));

self.addEventListener('periodicsync', e => { if (e.tag === 'rain-watch') e.waitUntil(runCheck()); });
self.addEventListener('message', e => { if (e.data === 'check-watch') e.waitUntil(runCheck()); });
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './', self.location).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    const c = cs.find(x => 'navigate' in x);
    return c ? c.navigate(url).then(x => (x || c).focus()) : self.clients.openWindow(url);
  }));
});
