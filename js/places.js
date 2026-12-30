/* Location picker: built-in list of Israeli localities + Open-Meteo geocoding. */
(function (R) {
  'use strict';
  const P = (name, region, lat, lon) => ({ name, region, lat, lon });
  R.PLACES = [
    P('תל אביב-יפו', 'מרכז', 32.0853, 34.7818), P('רמת אביב', 'תל אביב', 32.1130, 34.8040),P('ירושלים', 'ירושלים', 31.7683, 35.2137), P('חיפה', 'צפון', 32.7940, 34.9896),
    P('באר שבע', 'דרום', 31.2520, 34.7915), P('רמת השרון', 'מרכז', 32.1461, 34.8394), P('הרצליה', 'מרכז', 32.1663, 34.8433),
    P('רעננה', 'מרכז', 32.1848, 34.8713), P('כפר סבא', 'מרכז', 32.1750, 34.9070), P('הוד השרון', 'מרכז', 32.1500, 34.8880),
    P('פתח תקווה', 'מרכז', 32.0840, 34.8878), P('ראש העין', 'מרכז', 32.0956, 34.9566), P('רמת גן', 'מרכז', 32.0684, 34.8248),
    P('גבעתיים', 'מרכז', 32.0722, 34.8125), P('בני ברק', 'מרכז', 32.0807, 34.8338), P('חולון', 'מרכז', 32.0158, 34.7874),
    P('בת ים', 'מרכז', 32.0171, 34.7454), P('ראשון לציון', 'מרכז', 31.9730, 34.7925), P('נס ציונה', 'מרכז', 31.9293, 34.7987),
    P('רחובות', 'מרכז', 31.8928, 34.8113), P('יבנה', 'מרכז', 31.8781, 34.7397), P('מודיעין', 'מרכז', 31.8980, 35.0104),
    P('נתניה', 'שרון', 32.3215, 34.8532), P('חדרה', 'שרון', 32.4340, 34.9196), P('קיסריה', 'שרון', 32.5000, 34.9000),
    P('זכרון יעקב', 'צפון', 32.5707, 34.9520), P('יקנעם', 'צפון', 32.6590, 35.1090), P('עפולה', 'צפון', 32.6078, 35.2897),
    P('נצרת', 'צפון', 32.6996, 35.3035), P('טבריה', 'צפון', 32.7922, 35.5312), P('צפת', 'צפון', 32.9646, 35.4960),
    P('כרמיאל', 'צפון', 32.9190, 35.2950), P('עכו', 'צפון', 32.9281, 35.0820), P('נהריה', 'צפון', 33.0089, 35.0981),
    P('קריית שמונה', 'צפון', 33.2073, 35.5702), P('קצרין', 'צפון', 32.9928, 35.6900), P('בית שמש', 'ירושלים', 31.7470, 34.9881),
    P('מעלה אדומים', 'ירושלים', 31.7770, 35.2980), P('אריאל', 'שומרון', 32.1060, 35.1730), P('אשדוד', 'דרום', 31.8014, 34.6435),
    P('אשקלון', 'דרום', 31.6688, 34.5743), P('קריית גת', 'דרום', 31.6100, 34.7642), P('שדרות', 'דרום', 31.5250, 34.5960),
    P('ערד', 'דרום', 31.2589, 35.2128), P('דימונה', 'דרום', 31.0700, 35.0300), P('מצפה רמון', 'דרום', 30.6100, 34.8017),
    P('אילת', 'דרום', 29.5577, 34.9519)
  ];

  R.initPlaces = function () {
    const input = R.$('#loc-q'), list = R.$('#loc-list'), cur = R.$('#loc-mini-t');
    const showCur = () => {
      const l = R.state.loc;
      for (const selector of ['#loc-edit', '#fav-btn', '#home-btn', '#loc-card .settings']) {
        R.$(selector).hidden = !l;
      }
      if (!l) {
        cur.textContent = 'איפה להציג את התחזית?';
        return;
      }
      cur.innerHTML = `<b>${R.esc(l.name)}</b>${l.region ? ' · ' + R.esc(l.region) : ''}`;
    };
    showCur();
    R.onLoc(showCur);
    // On phones keep the first forecast close to the day buttons.
    const card = R.$('#loc-card'), edit = R.$('#loc-edit');
    const fold = c => {
      card.classList.toggle('collapsed', c);
      edit.setAttribute('aria-expanded', String(!c));
      edit.textContent = c ? 'שינוי מקום והגדרות' : 'סגירה';
    };
    fold(!!R.state.loc && (!!R.store.get('seen', false) || !!window.matchMedia?.('(max-width:700px)').matches));
    edit.addEventListener('click', () => {
      const open = card.classList.contains('collapsed');
      fold(!open);
      if (open) input.focus();
    });
    R.onLoc(() => { if (R.store.get('seen', false)) fold(true); });

    let results = [], active = -1, timer = null, seq = 0;
    const close = () => { list.hidden = true; active = -1; input.setAttribute('aria-expanded', 'false'); };
    const draw = () => {
      if (!results.length) { list.innerHTML = '<li class="muted">לא נמצאו תוצאות</li>'; list.hidden = false; return; }
      list.innerHTML = results.map((p, i) =>
        `<li role="option" data-i="${i}" class="${i === active ? 'act' : ''}"><b>${R.esc(p.name)}</b><span>${R.esc(p.region || '')}</span></li>`).join('');
      list.hidden = false; input.setAttribute('aria-expanded', 'true');
    };
    const pick = i => { const p = results[i]; if (!p) return; R.setLoc(p); input.value = ''; close(); };
    const norm = s => s.replace(/[-\s'"״׳]/g, '');

    input.addEventListener('input', () => {
      const v = input.value.trim();
      clearTimeout(timer);
      if (!v) { close(); return; }
      const nv = norm(v);
      results = R.PLACES.filter(p => norm(p.name).includes(nv)).slice(0, 8);
      active = results.length ? 0 : -1; draw();
      if (v.length < 2) return;
      const my = ++seq;
      timer = setTimeout(async () => {
        try {
          const j = await R.fetchJSON(R.api.geocode(v), { ttl: 864e5 });
          if (my !== seq) return;
          const extra = (j.results || []).map(r => ({ name: r.name, region: r.admin1 || r.admin2 || '', lat: r.latitude, lon: r.longitude, elevation: r.elevation }))
            .filter(r => !results.some(p => Math.abs(p.lat - r.lat) < 0.02 && Math.abs(p.lon - r.lon) < 0.02));
          results = results.concat(extra).slice(0, 10);
          if (active < 0 && results.length) active = 0;
          draw();
        } catch (e) { /* the built-in list still works offline */ }
      }, 300);
    });
    input.addEventListener('keydown', e => {
      if (list.hidden) return;
      if (e.key === 'ArrowDown') { active = Math.min(results.length - 1, active + 1); draw(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { active = Math.max(0, active - 1); draw(); e.preventDefault(); }
      else if (e.key === 'Enter') { pick(active); e.preventDefault(); }
      else if (e.key === 'Escape') close();
    });
    list.addEventListener('mousedown', e => { const li = e.target.closest('li[data-i]'); if (li) { e.preventDefault(); pick(+li.dataset.i); } });
    input.addEventListener('blur', () => setTimeout(close, 120));
    initFavs();
  };

  /* ---------- favourites, home place and "my location" (saved in this browser only) ---------- */
  // Legacy home/last-place records used the display name as the only live-mode marker.
  R.savedPlace = l => {
    if (!Number.isFinite(l?.lat) || !Number.isFinite(l.lon) || Math.abs(l.lat) > 90 || Math.abs(l.lon) > 180) return null;
    return l.live || l.name === 'המיקום שלי' ? { ...l, live: true } : l;
  };
  R.fixedPlace = l => l.live || l.name === 'המיקום שלי'
    ? { name: l.region || 'מקום שמור', region: '', lat: l.lat, lon: l.lon } : l;
  const same = (a, b) => !!a && !!b && (a.live || b.live ? !!a.live && !!b.live : R.locKey(a) === R.locKey(b));
  const plain = l => l.live ? { name: 'המיקום שלי', live: true, lat: l.lat, lon: l.lon, region: l.region || '' }
    : { name: l.name, region: l.region || '', lat: +l.lat, lon: +l.lon, elevation: l.elevation };
  R.favs = () => R.store.get('favs', []).map(R.savedPlace).filter(Boolean);
  R.homeLoc = () => R.savedPlace(R.store.get('home', null));

  function initFavs() {
    const favBtn = R.$('#fav-btn'), homeBtn = R.$('#home-btn'), geoBtn = R.$('#geo-btn'), box = R.$('#loc-favs');
    const draw = () => {
      const cur = R.state.loc, favs = R.favs(), home = R.homeLoc();
      const isFav = favs.some(f => same(f, cur)), isHome = same(home, cur);
      const live = !!cur?.live && !cur.stale;
      geoBtn.classList.toggle('on', live);
      geoBtn.setAttribute('aria-pressed', live);
      favBtn.textContent = isFav ? '★ במועדפים' : '☆ הוספה למועדפים';
      favBtn.setAttribute('aria-pressed', isFav);
      favBtn.classList.toggle('on', isFav);
      homeBtn.textContent = isHome ? '🏠 נפתח בכל כניסה' : '🏠 פתיחה תמיד במקום הזה';
      homeBtn.classList.toggle('on', isHome);
      homeBtn.setAttribute('aria-pressed', isHome);
      box.hidden = !favs.length;
      box.innerHTML = favs.length ? '<span class="muted small">מועדפים:</span>' + favs.map((f, i) =>
        `<button type="button" class="chip${same(f, cur) && !cur.stale && !R.locating ? ' on' : ''}" data-fav="${i}">${same(f, home) ? '🏠 ' : ''}${R.esc(f.name)}</button>`).join('') : '';
    };
    favBtn.addEventListener('click', () => {
      const cur = R.state.loc, favs = R.favs();
      const i = favs.findIndex(f => same(f, cur));
      if (i >= 0) {
        favs.splice(i, 1);
        if (same(R.homeLoc(), cur)) R.store.set('home', null);
        R.toast('הוסר מהמועדפים');
      } else { favs.push(plain(cur)); R.toast('נוסף למועדפים'); }
      R.store.set('favs', favs); draw(); R.syncURL();
    });
    homeBtn.addEventListener('click', () => {
      const cur = R.state.loc;
      if (same(R.homeLoc(), cur)) { R.store.set('home', null); R.toast('המקום כבר לא נפתח אוטומטית'); draw(); R.syncURL(); return; }
      R.store.set('home', cur.live ? cur : plain(cur));
      const favs = R.favs();
      if (!favs.some(f => same(f, cur))) { favs.unshift(plain(cur)); R.store.set('favs', favs); }
      R.toast(cur.name + ' ייפתח בכל כניסה לאתר');
      draw(); R.syncURL();
    });
    box.addEventListener('click', e => {
      const b = e.target.closest('[data-fav]'); if (!b) return;
      const f = R.favs()[+b.dataset.fav]; if (f?.live) locate();
      else if (f) R.setLoc(plain(f));
    });
    const skip = R.$('#skip-location');
    let request = 0, timer;
    function chooseManually() {
      reset();
      R.$('#loc-mini-t').textContent = 'בחרו יישוב לתחזית';
    }
    // Typing a town during the first fix is already a choice to search manually.
    R.$('#loc-q').addEventListener('input', () => {
      if (!R.state.loc && R.locating) chooseManually();
    });
    skip.addEventListener('click', () => {
      if (!R.locating) return;
      const l = R.state.loc;
      if (!l) {
        chooseManually();
        R.$('#loc-q').focus();
        return;
      }
      R.setLoc(l.live ? { ...l, stale: true, name: 'מיקום אחרון' } : l);
    });
    function reset() {
      request++;
      skip.hidden = true;
      clearTimeout(timer);
      R.locating = false;
      geoBtn.disabled = false;
      geoBtn.textContent = '📍 המיקום שלי';
    }
    R.onLoc(() => { reset(); draw(); });

    function locate(force = false) {
      if (R.locating) return;
      const id = ++request, previous = R.state.loc;
      R.locating = true;
      skip.hidden = false;
      skip.textContent = !previous ? 'בחירת יישוב ידנית' :
        'בלי להמתין · ' + (previous.live ? 'מיקום אחרון ' + (previous.region || '') : previous.name);
      box.querySelectorAll('.on').forEach(b => b.classList.remove('on'));
      geoBtn.disabled = true;
      geoBtn.textContent = '📍 מאתר…';
      geoBtn.setAttribute('aria-pressed', 'false');
      geoBtn.classList.remove('on');
      R.$('#loc-mini-t').textContent = previous ? 'מאתר מיקום עדכני…' : 'לתחזית מקומית, אפשרו גישה למיקום או חפשו יישוב';
      if (previous) R.forecast.waitForLocation();
      const fail = err => {
        if (id !== request) return;
        if (!previous) {
          reset();
          const status = R.$('#loc-mini-t');
          if (!navigator.geolocation) status.textContent = 'המיקום הנוכחי לא זמין בדפדפן הזה. חפשו יישוב לתחזית.';
          else if (err?.code === 1) status.textContent = 'אין הרשאה למיקום. חפשו יישוב או אפשרו גישה למיקום בדפדפן.';
          else status.textContent = 'לא התקבל מיקום. חפשו יישוב או נסו שוב דרך ״המיקום שלי״.';
          return;
        }
        const fallback = previous.live ? { ...previous, name: 'מיקום אחרון', stale: true } : previous;
        R.setLoc(fallback, force);
        if (!fallback.live) R.$('#loc-mini-t').prepend('מיקום חלופי · ');
        R.toast(err?.code === 1 ? 'אין הרשאה למיקום. מוצג המקום הקודם.' : 'לא התקבל מיקום עדכני. מוצג המקום הקודם.');
      };
      if (!navigator.geolocation) { geoBtn.hidden = true; return fail(); }
      timer = setTimeout(fail, 13000);
      try {
        navigator.geolocation.getCurrentPosition(p => {
          if (id !== request) return;
          const { latitude, longitude } = p.coords;
          if (!Number.isFinite(p.timestamp) || Math.abs(Date.now() - p.timestamp) > 60000 ||
              !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
              Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return fail();
          // Keep only rounded coordinates, also for links and the last known location.
          const lat = Math.round(latitude * 100) / 100, lon = Math.round(longitude * 100) / 100;
          const near = R.PLACES.map(pl => ({ pl, d: R.distKm(pl, { lat, lon }) })).sort((a, b) => a.d - b.d)[0];
          const loc = { name: 'המיקום שלי', region: near && near.d < 7 ? 'ליד ' + near.pl.name : '', lat, lon, live: true };
          if (R.homeLoc()?.live) R.store.set('home', loc);
          R.setLoc(loc, force);
        }, fail, { timeout: 12000, maximumAge: 0 });
      } catch (e) { fail(e); }
    }
    R.locate = locate;
    geoBtn.addEventListener('click', () => locate());
    const resume = () => {
      if (document.visibilityState === 'visible' && R.state.loc?.live) locate();
    };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && R.locating && R.state.loc?.live) reset();
      else resume();
    });
    window.addEventListener('pageshow', e => { if (e.persisted) resume(); });
    draw();
  }
})(window.R);
