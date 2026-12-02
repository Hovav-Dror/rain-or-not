/* Tab: map — rain over the whole country, the five models side by side, plus how many of them agree.
   The grid (0.25°, about the global models' resolution) is prepared every 3 hours by server/grid-collect.py,
   so opening the tab loads five small files; nothing loads until the tab is opened. */
(function (R) {
  'use strict';
  const M = R.map = {};
  const BASE = 'ims/grid/';
  const BOX = { w: 33.875, e: 36.125, s: 29.375, n: 33.625 };   // grid cell edges
  const ASPECT = (BOX.e - BOX.w) * Math.cos(31.5 * Math.PI / 180) / (BOX.n - BOX.s);
  const PERIODS = { 6: '6 שעות', 24: 'יממה', 72: '3 ימים' };
  // mm in the period -> colour (light to heavy), the same idea as the intensity pills
  const SCALE = [[0.2, 'rgba(103,232,249,.55)'], [1, '#22d3ee'], [3, '#3b82f6'], [6, '#1d4ed8'], [10, '#7c3aed'], [20, '#c026d3'], [40, '#e11d48']];
  const AGREE = ['rgba(0,0,0,0)', 'rgba(148,163,184,.35)', 'rgba(96,165,250,.45)', 'rgba(59,130,246,.65)', 'rgba(37,99,235,.85)', '#1e40af'];
  const AGREE_MM = 1;
  let data = null, loading = null, period = 6, start = null;
  // One map or all of them. Phones default to one map (the median of the models), wider screens to all.
  const VIEW_KEY = 'rn:mapView';
  let view = (() => { try { return localStorage.getItem(VIEW_KEY); } catch (e) { return null; } })() || (window.innerWidth < 700 ? 'median' : 'all');  // start: hours from T0 of the shown block's start

  // Coast, lakes and a few towns for orientation (lat, lon). Hand-drawn at about 1 km, ample for a 25 km grid.
  const COAST = [[33.625, 35.41], [33.56, 35.37], [33.4, 35.26], [33.27, 35.19], [33.12, 35.14], [33.09, 35.105], [33.01, 35.09], [32.93, 35.07],
    [32.86, 35.07], [32.8, 35.04], [32.82, 35.0], [32.835, 34.955], [32.75, 34.95], [32.69, 34.935], [32.61, 34.915], [32.5, 34.89], [32.45, 34.87],
    [32.33, 34.845], [32.17, 34.795], [32.08, 34.765], [32.05, 34.75], [31.93, 34.69], [31.8, 34.63], [31.67, 34.55], [31.61, 34.51],
    [31.52, 34.43], [31.42, 34.34], [31.35, 34.28], [31.29, 34.22], [31.23, 34.12], [31.17, 33.875]];
  const GULF = [[29.375, 34.83], [29.49, 34.895], [29.54, 34.93], [29.555, 34.955], [29.53, 35.0], [29.375, 34.975]];
  const KINNERET = [[32.905, 35.6], [32.87, 35.65], [32.8, 35.645], [32.72, 35.6], [32.71, 35.575], [32.79, 35.52], [32.86, 35.535]];
  const DEAD_SEA = [[31.77, 35.56], [31.7, 35.47], [31.55, 35.4], [31.45, 35.39], [31.25, 35.4], [31.08, 35.43], [31.1, 35.46], [31.27, 35.45],
    [31.4, 35.53], [31.55, 35.58], [31.7, 35.59]];
  const TOWNS = [['חיפה', 32.79, 34.99], ['תל אביב', 32.08, 34.78], ['ירושלים', 31.77, 35.21], ['באר שבע', 31.25, 34.79], ['אילת', 29.56, 34.95], ['טבריה', 32.79, 35.53, 1]];  // 1: label east of the dot

  M.init = function () {
    R.$('#tab-map').addEventListener('click', e => {
      // a small map in the side-by-side view opens large on click
      const small = e.target.closest('.mapgrid .mapp');
      const p = e.target.closest('[data-period]'), s = e.target.closest('[data-step]'),
        v = e.target.closest('[data-view]') || (small && { dataset: { view: small.querySelector('canvas').dataset.k } });
      if (v) { view = v.dataset.view; try { localStorage.setItem(VIEW_KEY, view); } catch (err) { /* not remembered */ } render(); }
      if (p) { period = +p.dataset.period; start = clamp(snap(start)); render(); }
      if (s) { start = clamp(start + 6 * +s.dataset.step); render(); }
    });
    R.$('#tab-map').addEventListener('input', e => { if (e.target.id === 'map-slider') { start = +e.target.value; draw(); label(); } });
    window.addEventListener('resize', () => { if (R.currentTab === 'map' && data) draw(); });
    R.onLoc(() => { if (R.currentTab === 'map' && data) draw(); });
  };

  M.show = async function () {
    if (data) { render(); return; }
    const out = R.$('#map-out');
    out.innerHTML = R.loading('טוען מפות גשם…');
    loading = loading || Promise.all(R.CORE_MODELS.map(m => R.fetchJSON(BASE + m.id + '.json', { ttl: 30 * 60e3 }).then(j => [m, j]).catch(() => [m, null])));
    const res = await loading; loading = null;
    const ok = res.filter(([, j]) => j);
    if (!ok.length) { out.innerHTML = R.errorBox('מפות הגשם זמינות רק באתר numbersguys.com/weather.'); return; }
    ok.forEach(([, j]) => { if (j.enc === 'rle10' && !j._dec) { j.p = j.p.map(unrle); j._dec = true; } });
    const t0 = Math.min(...ok.map(([, j]) => hours(j.time0)));
    data = { t0, models: ok.map(([m, j]) => ({ m, j, off: hours(j.time0) - t0, n: j.p[0].length })), issued: ok[0][1].issued };
    data.max = Math.max(...data.models.map(x => x.off + x.n));
    const now = hours(R.todayStr() + 'T' + String(R.nowHour()).padStart(2, '0') + ':00') - t0;
    start = clamp(snap(now));
    render();
  };

  /* server/grid-collect.py compacts each series: n >= 0 -> n tenths of a mm; -k -> k dry hours; null -> no value */
  const unrle = arr => { const out = []; for (const v of arr) { if (v == null) out.push(null); else if (v < 0) for (let i = 0; i < -v; i++) out.push(0); else out.push(v / 10); } return out; };
  /* hours since 1970 for a local "YYYY-MM-DDTHH:00" key, treated as naive (fine for 6-hour steps) */
  const hours = k => Date.parse(k.slice(0, 13) + ':00:00Z') / 36e5;
  const keyOf = h => new Date((data.t0 + h) * 36e5).toISOString().slice(0, 13);
  const snap = h => h - (((data.t0 + h) % 6) + 6) % 6;   // blocks start at 00, 06, 12, 18 local
  const clamp = h => Math.max(snap(6), Math.min(h, snap(data.max - period)));

  /* total rain at grid point i for one model over [start, start+period): hours ending start+1 .. start+period */
  function total(x, i) {
    let t = 0;
    for (let k = start + 1; k <= start + period; k++) {
      const v = x.j.p[i][k - x.off];
      if (v == null) return null;
      t += v;
    }
    return t;
  }

  function label() {
    const a = keyOf(start), b = keyOf(start + period);
    const day = s => R.esc(R.dayLabel(s.slice(0, 10))), h = s => +s.slice(11, 13);
    R.$('#map-when').innerHTML = a.slice(0, 10) === b.slice(0, 10) || (h(b) === 0 && period === 6)
      ? `${day(a)} · ${R.range(h(a), h(b) || 24)}` : `${day(a)} <span dir="ltr">${R.hh(h(a))}</span> עד ${day(b)} <span dir="ltr">${R.hh(h(b))}</span>`;
  }

  function render() {
    const out = R.$('#map-out');
    out.innerHTML = `
      <div class="map-ctl">
        <div class="seg" role="group" aria-label="תקופה">${Object.entries(PERIODS).map(([k, t]) =>
          `<button type="button" data-period="${k}" class="${+k === period ? 'on' : ''}" aria-pressed="${+k === period}">${t}</button>`).join('')}</div>
        <div class="map-time">
          <button type="button" class="chip" data-step="-1" aria-label="מוקדם יותר">→</button>
          <b id="map-when"></b>
          <button type="button" class="chip" data-step="1" aria-label="מאוחר יותר">←</button>
        </div>
        <input type="range" id="map-slider" min="${clamp(-1e9)}" max="${clamp(1e9)}" step="6" value="${start}" aria-label="זמן">
      </div>
      <div class="map-views" role="group" aria-label="איזו מפה">${views().map(([k, t]) =>
        `<button type="button" class="chip${k === view ? ' on' : ''}" data-view="${k}" aria-pressed="${k === view}">${t}</button>`).join('')}</div>
      ${view === 'all' ? `<div class="mapgrid">${data.models.map((x, k) => fig(k, `<b>${R.esc(x.m.he)}</b> <small>${R.esc(x.m.code)}</small>`)).join('')}
        ${fig('agree', `<b>כמה מסכימים</b> <small>≥${AGREE_MM} מ״מ</small>`, 'agree')}</div>`
        : `<div class="mapone">${fig(view, caption(view), view === 'agree' ? 'agree' : '')}</div>`}
      ${view !== 'agree' ? `<div class="legend map-legend"><span class="muted">מ״מ ב${PERIODS[period]}:</span>${SCALE.map(([v, c], i) =>
        `<span><i style="background:${c}"></i>${v}${SCALE[i + 1] ? '–' + SCALE[i + 1][0] : '+'}</span>`).join('')}</div>` : ''}
      ${view === 'agree' || view === 'all' ? `<div class="legend map-legend"><span class="muted">כמה מודלים צופים גשם:</span>${AGREE.slice(1).map((c, i) =>
        `<span><i style="background:${c}"></i>${i + 1}</span>`).join('')}</div>` : ''}
      ${view === 'all' ? '<p class="muted small">לחיצה על מפה מציגה אותה בגדול.</p>' : ''}
      ${view === 'median' ? '<p class="muted small">חציון: בכל נקודה, הכמות האמצעית מבין חמשת המודלים. היא לא מושפעת ממודל אחד קיצוני, ולכן מתאימה כמפה אחת.</p>' : ''}
      <p class="muted small">רשת של כ-25 ק״מ, כמו הרזולוציה של המודלים הגלובליים, ולכן מקלחת מקומית לא תופיע. המפות עודכנו ב-${R.esc(new Date(data.issued).toLocaleTimeString('he-IL', { timeZone: R.TZ, hour: '2-digit', minute: '2-digit' }))}.
        ● = המקום שבחרתם. מקור: Open-Meteo.</p>`;
    label();
    draw();
  }

  const views = () => [['median', 'חציון המודלים'], ...data.models.map((x, k) => [String(k), x.m.he]), ['agree', 'כמה מסכימים'], ['all', 'כל המפות']];
  const caption = v => v === 'median' ? '<b>חציון חמשת המודלים</b>' : v === 'agree' ? `<b>כמה מודלים צופים גשם</b> <small>≥${AGREE_MM} מ״מ</small>`
    : `<b>${R.esc(data.models[+v].m.he)}</b> <small>${R.esc(data.models[+v].m.code)}</small>`;
  const fig = (k, cap, cls = '') => `<figure class="mapp ${cls}"${view === 'all' ? ' title="לחיצה: הצגה בגדול"' : ''}><figcaption>${cap}</figcaption><canvas data-k="${k}"></canvas></figure>`;
  const median = a => { const s = a.filter(v => v != null).sort((x, y) => x - y); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

  function draw() {
    const slider = R.$('#map-slider'); if (slider) slider.value = start;
    const grids = data.models.map(x => x.j.lats.flatMap((_, a) => x.j.lons.map((_, b) => total(x, a * x.j.lons.length + b))));
    R.$$('#map-out canvas').forEach(cv => {
      const k = cv.dataset.k;
      const vals = k === 'agree'
        ? grids[0].map((_, i) => { const av = grids.filter(g => g[i] != null); return av.length ? av.filter(g => g[i] >= AGREE_MM).length : null; })
        : k === 'median' ? grids[0].map((_, i) => median(grids.map(g => g[i])))
        : grids[+k];
      if (cv.closest('.mapone')) {  // one map: as large as fits on the screen, without scrolling past it
        const box = cv.closest('.mapone').clientWidth;
        cv.style.width = Math.round(Math.min(box, 460, Math.max(220, (window.innerHeight - 170) * ASPECT))) + 'px';
      }
      paint(cv, vals, k === 'agree');
    });
  }

  function color(v, agree) {
    if (v == null) return null;
    if (agree) return AGREE[Math.min(5, v)];
    let c = null;
    for (const [t, col] of SCALE) if (v >= t) c = col;
    return c;
  }

  function paint(cv, vals, agree) {
    const { lats, lons } = data.models[0].j;
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = Math.round(W / ASPECT);
    cv.style.height = H + 'px'; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const X = lon => (lon - BOX.w) / (BOX.e - BOX.w) * W, Y = lat => (BOX.n - lat) / (BOX.n - BOX.s) * H;
    const poly = (pts, close) => { g.beginPath(); pts.forEach(([a, b], i) => i ? g.lineTo(X(b), Y(a)) : g.moveTo(X(b), Y(a))); if (close) g.closePath(); };
    // land and sea
    g.fillStyle = '#26354f'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#0a1322';
    poly([...COAST, [BOX.n, BOX.w]], true); g.fill();
    poly(GULF, true); g.fill();
    // rain: bilinear interpolation of the grid; the grid is coarse, so a smooth field reads better than squares
    const step = 3;
    const nLat = lats.length, nLon = lons.length;
    for (let py = 0; py < H; py += step) {
      const lat = BOX.n - (py + step / 2) / H * (BOX.n - BOX.s);
      const fy = Math.max(0, Math.min(nLat - 1.001, (lat - lats[0]) / 0.25)), a0 = Math.floor(fy), ty = fy - a0;
      for (let px = 0; px < W; px += step) {
        const lon = BOX.w + (px + step / 2) / W * (BOX.e - BOX.w);
        const fx = Math.max(0, Math.min(nLon - 1.001, (lon - lons[0]) / 0.25)), b0 = Math.floor(fx), tx = fx - b0;
        const q = [vals[a0 * nLon + b0], vals[a0 * nLon + b0 + 1], vals[(a0 + 1) * nLon + b0], vals[(a0 + 1) * nLon + b0 + 1]];
        if (q.some(v => v == null)) continue;
        const v = agree ? q[(ty >= .5) * 2 + (tx >= .5)] : (q[0] * (1 - tx) + q[1] * tx) * (1 - ty) + (q[2] * (1 - tx) + q[3] * tx) * ty;
        const c = color(v, agree); if (!c) continue;
        g.fillStyle = c; g.fillRect(px, py, step, step);
      }
    }
    // outlines
    g.strokeStyle = 'rgba(203,213,225,.75)'; g.lineWidth = 1;
    poly(COAST, false); g.stroke(); poly(GULF, true); g.stroke();
    g.fillStyle = '#0a1322';
    for (const lake of [KINNERET, DEAD_SEA]) { poly(lake, true); g.fill(); g.stroke(); }
    // towns
    const small = W < 140;
    g.font = `${small ? 9 : 11}px Heebo, sans-serif`; g.textAlign = 'right'; g.direction = 'rtl';
    for (const [name, la, lo, east] of TOWNS) {
      g.fillStyle = 'rgba(226,232,240,.9)'; g.beginPath(); g.arc(X(lo), Y(la), 1.6, 0, 7); g.fill();
      if (small && (name === 'טבריה' || name === 'אילת')) continue;
      g.textAlign = east ? 'left' : 'right';
      g.strokeStyle = 'rgba(10,19,34,.8)'; g.lineWidth = 3; g.strokeText(name, X(lo) + (east ? 4 : -4), Y(la) + 4);
      g.fillText(name, X(lo) + (east ? 4 : -4), Y(la) + 4);
    }
    // the chosen place
    const L = R.state.loc;
    if (L && L.lat >= BOX.s && L.lat <= BOX.n && L.lon >= BOX.w && L.lon <= BOX.e) {
      g.fillStyle = '#fb923c'; g.strokeStyle = '#0b1220'; g.lineWidth = 2;
      g.beginPath(); g.arc(X(L.lon), Y(L.lat), 4.5, 0, 7); g.fill(); g.stroke();
    }
  }
})(window.R);
