/* Location picker: built-in list of Israeli localities + Open-Meteo geocoding. */
(function (R) {
  'use strict';
  const P = (name, region, lat, lon) => ({ name, region, lat, lon });
  R.PLACES = [
    P('תל אביב-יפו', 'מרכז', 32.0853, 34.7818), P('ירושלים', 'ירושלים', 31.7683, 35.2137), P('חיפה', 'צפון', 32.7940, 34.9896),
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
    const input = R.$('#loc-q'), list = R.$('#loc-list'), cur = R.$('#loc-cur');
    const showCur = () => {
      const l = R.state.loc;
      cur.innerHTML = `נבחר: <b>${R.esc(l.name)}</b>${l.region ? ' · ' + R.esc(l.region) : ''}`;
    };
    showCur();
    R.onLoc(showCur);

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
          const extra = (j.results || []).map(r => ({ name: r.name, region: r.admin1 || r.admin2 || '', lat: r.latitude, lon: r.longitude }))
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
  };
})(window.R);
