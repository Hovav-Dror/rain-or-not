/* App shell: tabs, settings, shareable URL. */
(function (R) {
  'use strict';
  const TABS = ['forecast', 'map', 'history', 'accuracy', 'about'];
  // Before the redesign "backtest" and "stats" were tabs of their own; old links and buttons still use them.
  const ACC = { backtest: 'bt', stats: 'st' };
  let accView = 'bt';
  function showAcc(v) {
    accView = v;
    if (v === 'st') R.stats.refreshChecks?.();
    ['bt', 'st'].forEach(k => {
      R.$('#acc-' + k).hidden = k !== v;
      const b = R.$(`[data-acc="${k}"]`); b.classList.toggle('on', k === v); b.setAttribute('aria-pressed', k === v);
    });
  }
  R.currentTab = 'forecast';

  function readURL() {
    const p = new URLSearchParams(location.search);
    const out = { tab: p.get('tab'), day: p.get('day') != null ? +p.get('day') : null };
    const lat = parseFloat(p.get('lat')), lon = parseFloat(p.get('lon'));
    if (isFinite(lat) && isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) out.loc = { lat, lon, name: (p.get('name') || 'מיקום').slice(0, 60), region: (p.get('region') || '').slice(0, 40) };
    const wp = s => { const [date, f, t] = s.split('_'); return /^\d{4}-\d\d-\d\d$/.test(date) ? { date, from: +f, to: +t } : null; };
    if (p.get('w')) out.windows = p.get('w').split(',').map(wp).filter(Boolean);
    if (p.get('bt')) out.bt = wp(p.get('bt'));
    return out;
  }
  /** Query string for the current view. The address bar leaves out the home place, so a bookmark or
   *  autocompleted address keeps opening at home; the share link (full=true) always names the place. */
  R.viewQuery = function (full) {
    const l = full && R.state.loc ? R.fixedPlace(R.state.loc) : R.state.loc, home = R.homeLoc();
    const p = new URLSearchParams();
    p.set('tab', R.currentTab === 'accuracy' ? (accView === 'st' ? 'stats' : 'backtest') : R.currentTab);
    if (l && (full || (!l.live && (!home || home.live || R.locKey(home) !== R.locKey(l))))) {
      p.set('lat', l.lat.toFixed(4)); p.set('lon', l.lon.toFixed(4)); p.set('name', l.name);
      if (l.region) p.set('region', l.region);
    }
    if (R.currentTab === 'forecast') Object.entries(R.forecast.urlParams()).forEach(([k, v]) => p.set(k, v));
    if (R.currentTab === 'accuracy' && accView === 'bt') { const b = R.backtest.params(); p.set('bt', `${b.date}_${b.from}_${b.to}`); }
    return '?' + p.toString();
  };
  R.syncURL = function () {
    try { history.replaceState(null, '', R.viewQuery(false)); } catch (e) { /* file:// in some browsers */ }
  };

  let waitingForPlace = false, requestedLocation = false;
  R.go = function (tab) {
    if (ACC[tab]) { showAcc(ACC[tab]); tab = 'accuracy'; }
    if (!TABS.includes(tab)) tab = 'forecast';
    R.currentTab = tab;
    waitingForPlace = !R.state.loc && tab !== 'about';
    TABS.forEach(t => {
      R.$('#tab-' + t).hidden = t !== tab || waitingForPlace;
      const b = R.$(`[data-tab="${t}"]`);
      b.classList.toggle('on', t === tab); b.setAttribute('aria-selected', t === tab);
    });
    R.$('#loc-card').hidden = tab === 'about';
    if (waitingForPlace) {
      if (!requestedLocation) {
        requestedLocation = true;
        R.locate();
      }
      R.syncURL();
      return;
    }
    if (tab === 'about') window.scrollTo(0, R.$('.hero').offsetHeight);
    if (tab === 'forecast') R.forecast.show();
    R.historyView.show(tab === 'history');
    if (tab === 'map') R.map.show();
    R.syncURL();
  };

  function initSettings() {
    const thr = R.$('#set-thr');
    thr.value = String(R.settings.threshold);
    thr.addEventListener('change', () => {
      R.settings.threshold = +thr.value; R.saveSettings(); R.watch.sync();
      R.forecast.rerender(); R.backtest.rerender(); R.stats.rerender();
    });
    R.$('#set-extra').innerHTML = R.EXTRA_MODELS.map(m =>
      `<label class="chk"><input type="checkbox" value="${m.id}"${R.settings.extra.includes(m.id) ? ' checked' : ''}> ${R.esc(m.he)} <small>${R.esc(m.code)}</small></label>`).join('');
    R.$('#set-extra').addEventListener('change', () => {
      R.settings.extra = R.$$('#set-extra input:checked').map(i => i.value); R.saveSettings();
      if (R.currentTab === 'forecast') R.forecast.show();
      R.toast('המודלים עודכנו. בלשונית ״דיוק״ צריך להריץ שוב את הבדיקה.');
    });
    R.$('#share').addEventListener('click', async () => {
      R.syncURL();
      const link = location.origin + location.pathname + R.viewQuery(true);
      try { await navigator.clipboard.writeText(link); R.toast('הקישור הועתק'); }
      catch (e) { R.toast('העתיקו את הכתובת משורת הדפדפן'); }
    });
  }

  /* New deploys. An installed app on iOS comes back from the background with the old page still in memory,
   * and has no reload button, so the page checks version.json itself whenever it returns to the screen.
   * On forecast, map and about it reloads at once (the URL keeps the place, tab and windows); on backtest
   * and stats a reload would drop results the user ran, so it offers a button instead.
   * Only the assembled site has ?v= on its scripts; a local copy without it never checks. */
  function initUpdates() {
    const s = document.querySelector('script[src*="js/app.js?v="]');
    const mine = s && new URL(s.src).searchParams.get('v');
    if (!mine) return;
    let last = 0, offered = false;
    async function check() {
      if (document.visibilityState !== 'visible' || offered || Date.now() - last < 60e3) return;
      last = Date.now();
      let v;
      try {
        const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
        if (!r.ok) return;
        v = (await r.json()).v;
      } catch (e) { return; }   // offline: keep the page as it is
      if (!v || v === mine) return;
      if (['forecast', 'map', 'about'].includes(R.currentTab)) { R.syncURL(); location.reload(); return; }
      offered = true;
      const bar = document.createElement('button');
      bar.id = 'update-bar'; bar.type = 'button';
      bar.textContent = 'יש גרסה חדשה של האתר. לחצו לרענון';
      bar.addEventListener('click', () => { R.syncURL(); location.reload(); });
      document.body.appendChild(bar);
    }
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', e => { if (e.persisted) check(); });
    window.addEventListener('focus', check);
  }

  /* Installable web app: service worker (offline page) and an install button where the browser offers one. */
  function initInstall() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.register('sw.js').catch(() => { /* the site works without it */ });
    }
    const help = R.$('#install-help');
    if (navigator.standalone || window.matchMedia('(display-mode: standalone)').matches) return;
    help.hidden = false;
    help.addEventListener('click', () => {
      R.go('about');
      R.$('#install-guide h2').focus({ preventScroll: true });
    });
    const btn = R.$('#install-btn');
    let prompt = null;
    window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); prompt = e; btn.hidden = false; });
    window.addEventListener('appinstalled', () => { help.hidden = true; btn.hidden = true; prompt = null; R.toast('האתר הותקן'); });
    btn.addEventListener('click', async () => {
      if (!prompt) return;
      prompt.prompt();
      try { await prompt.userChoice; } catch (e) { /* ignore */ }
      prompt = null; btn.hidden = true;
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    const u = readURL();
    // A link that names a place wins (shared links); otherwise the saved home place; otherwise the last place used.
    const home = R.homeLoc();
    if (u.loc) R.state.loc = R.fixedPlace(u.loc);
    else if (home) R.state.loc = home;
    else R.state.loc = R.savedPlace(R.state.loc);
    R.initPlaces();
    initSettings();
    R.forecast.init(u.windows, u.day);
    R.$$('[data-acc]').forEach(b => b.addEventListener('click', () => { showAcc(b.dataset.acc); R.syncURL(); }));
    R.backtest.init(u.bt);
    R.stats.init();
    R.map.init();
    R.$$('[data-tab]').forEach(b => b.addEventListener('click', () => R.go(b.dataset.tab)));
    R.$$('[data-goto]').forEach(b => b.addEventListener('click', e => { e.preventDefault(); R.go(b.dataset.goto); }));
    R.onLoc(() => waitingForPlace ? R.go(R.currentTab) : R.syncURL());
    if (R.state.loc?.live) R.locate();
    R.go(u.tab || 'forecast');
    // Returning visitors get a short header (and a folded place card, see places.js).
    document.body.classList.toggle('returning', !!R.store.get('seen', false));
    R.store.set('seen', true);
    initInstall();
    initUpdates();
    R.watch.init();
  });
})(window.R);
