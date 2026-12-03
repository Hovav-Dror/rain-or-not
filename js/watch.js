/* Watched windows: tell the user when the forecast for a window they care about changes its mind.
 * The list lives in localStorage (for the page) and is mirrored into IndexedDB, where the service worker can
 * read it. Three ways a change reaches the user:
 *   - the forecast tab, whenever it shows a watched window (any browser);
 *   - on every visit, the service worker checks all watched windows and notifies (if notifications are allowed);
 *   - Periodic Background Sync, a few times a day with the site closed: Chrome/Android, installed app only.
 * There is no push server, so an iPhone gets the change when the app is opened, not in the background.
 * A "change" is a move between the verdict levels of the forecast tab (dry … wet), not every 0.1 mm. */
(function (R) {
  'use strict';
  const W = R.watch = {};
  const KEY = 'watch';
  const wkey = (w, loc) => R.locKey(loc) + '|' + w.date + '_' + w.from + '_' + w.to;
  /** Verdict level 0 (all dry) … 4 (all wet), as in the forecast tab. */
  W.level = (wet, n) => { if (!n) return null; const r = wet / n; return r === 0 ? 0 : r < 0.34 ? 1 : r < 0.67 ? 2 : r < 1 ? 3 : 4; };
  const LEVEL_HE = ['יבש', 'כנראה יבש', 'לא ודאי', 'כנראה גשם', 'גשם'];

  const list = () => R.store.get(KEY, []).filter(x => x.date >= R.todayStr());
  const save = l => { R.store.set(KEY, l); mirror(l); };

  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('rn', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  /** The page decides which windows are watched; the last forecast seen (wet, n, at) is whichever side saw it
   *  later, so a change the service worker already reported is not reported again. */
  async function mirror(l) {
    try {
      const db = await idb();
      const merged = await new Promise((res, rej) => {
        const t = db.transaction('kv', 'readwrite'), st = t.objectStore('kv');
        let out = l;
        const g = st.get('watch');
        g.onsuccess = () => {
          const sw = new Map(((g.result && g.result.list) || []).map(x => [x.key, x]));
          out = l.map(x => { const y = sw.get(x.key); return y && (y.at || 0) > (x.at || 0) ? { ...x, wet: y.wet, n: y.n, at: y.at } : x; });
          st.put({ list: out, thr: R.settings.threshold }, 'watch');
        };
        t.oncomplete = () => res(out); t.onerror = () => rej(t.error);
      });
      R.store.set(KEY, merged);
    } catch (e) { /* no IndexedDB (private mode): the forecast tab still shows changes */ }
  }

  W.has = (w, loc) => list().some(x => x.key === wkey(w, loc));

  W.toggle = async function (w) {
    const loc = R.state.loc, k = wkey(w, loc), l = list();
    const i = l.findIndex(x => x.key === k);
    if (i >= 0) { l.splice(i, 1); save(l); R.toast('ההתראה בוטלה'); return; }
    l.push({ key: k, loc: { name: loc.name, region: loc.region || '', lat: loc.lat, lon: loc.lon }, date: w.date, from: w.from, to: w.to, wet: null, n: null, at: 0 });
    save(l);
    let perm = 'Notification' in window ? Notification.permission : 'unsupported';
    if (perm === 'default') { try { perm = await Notification.requestPermission(); } catch (e) { perm = 'denied'; } }
    const bg = perm === 'granted' && await registerSync();
    R.toast(perm !== 'granted'
      ? 'הדפדפן לא מאפשר התראות. השינוי יוצג כאן כשתפתחו את האתר.'
      : bg ? 'נבדוק ברקע כמה פעמים ביום ונתריע אם התחזית משתנה.'
      : 'נתריע כשתפתחו את האתר. בדיקה ברקע עובדת רק באפליקציה מותקנת באנדרואיד.');
  };

  async function registerSync() {
    try {
      const reg = await navigator.serviceWorker.ready;
      if (!('periodicSync' in reg)) return false;
      const st = await navigator.permissions.query({ name: 'periodic-background-sync' });
      if (st.state !== 'granted') return false;
      await reg.periodicSync.register('rain-watch', { minInterval: 3 * 36e5 });
      return true;
    } catch (e) { return false; }
  }

  /** Called by the forecast tab for each window it shows: a watched window whose level moved gets a note. */
  W.seen = function (w, loc, wet, n) {
    const l = list(), x = l.find(y => y.key === wkey(w, loc));
    if (!x) return;
    const was = x.wet == null ? null : W.level(x.wet, x.n), now = W.level(wet, n);
    if (x.wet === wet && x.n === n) return;
    if (was != null && now != null && was !== now) {
      R.toast(`${R.dayLabel(w.date)} ${R.hh(w.from)}–${R.hh(w.to)}: התחזית השתנתה מ״${LEVEL_HE[was]}״ ל״${LEVEL_HE[now]}״`);
    }
    x.wet = wet; x.n = n; x.at = Date.now();
    save(l);
  };

  W.sync = () => save(list());   // after a change of the rain threshold

  /** On every visit: drop past windows, mirror the threshold, and let the service worker check the other places. */
  W.init = function () {
    save(list());
    if (!list().length || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.ready.then(reg => { if (reg.active) reg.active.postMessage('check-watch'); }).catch(() => {});
  };
})(window.R);
