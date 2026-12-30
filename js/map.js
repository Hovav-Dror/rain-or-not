/* Tab: map — rain over the whole country, the five models side by side, plus how many of them agree.
   One timeline from two days ago into the forecast, an hour at a time: past hours show what the models computed in
   the first hours of each run (the nearest they come to what fell) with the IMS rain gauges over them, later hours the
   forecast. By default the colours are rain per hour, the same four steps as the forecast tab, so a state looks the
   same everywhere; a total in mm stays available as a second mode with its own scale.
   The grid (0.25°, about the global models' resolution) is prepared every 3 hours by server/grid-collect.py and the
   gauges every 20 minutes by server/ims-collect.py, so opening the tab loads a few small files. */
(function (R) {
  'use strict';
  const M = R.map = {};
  const BASE = 'ims/grid/';
  const BOX = { w: 33.875, e: 36.125, s: 29.375, n: 33.625 };   // grid cell edges
  const ASPECT = (BOX.e - BOX.w) * Math.cos(31.5 * Math.PI / 180) / (BOX.n - BOX.s);
  const PERIODS = { 1: 'שעה', 3: '3 שעות', 6: '6 שעות', 24: 'יממה' };
  const STEP = { 1: 1, 3: 3, 6: 6, 24: 6 };   // slider step for each period; days move by 6 hours
  // Rain per hour: the forecast tab's steps (R.iClass) and colours (--i1..--i4), read from the CSS in init.
  const RATE = [[0.05, '--i1', 'טפטוף'], [0.3, '--i2', 'גשם קל'], [1.5, '--i3', 'גשם'], [5, '--i4', 'גשם חזק']];
  // Total mm in the period, a different unit, so a separate scale
  const TOTAL = [[0.2, 'rgba(103,232,249,.55)'], [1, '#22d3ee'], [3, '#3b82f6'], [6, '#1d4ed8'], [10, '#fbbf24'], [20, '#f97316'], [40, '#e11d48']];
  const AGREE = ['rgba(0,0,0,0)', 'rgba(148,163,184,.35)', 'rgba(96,165,250,.45)', 'rgba(59,130,246,.65)', 'rgba(37,99,235,.85)', '#1e40af'];
  const AGREE_RATE = 0.3, AGREE_MM = 1;   // "predicts rain": light rain in some hour, or 1 mm in the period
  let data = null, gauges = null, loading = null, period = 1, start = null, timer = null;
  // The rain radar view (server/radar-collect.py): its own 5-minute timeline, the last hour and an hour ahead.
  let radar = null, rIdx = 0, rTimer = null;
  let street = null, local = true, camera = null;
  // One map or all of them. Prefer radar when available, then remember the chosen view.
  const VIEW_KEY = 'rn:mapView', MODE_KEY = 'rn:mapMode';
  const stored = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const store = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* not remembered */ } };
  let view = stored(VIEW_KEY) || 'radar';
  let mode = stored(MODE_KEY) === 'total' ? 'total' : 'rate';   // rate: mm per hour (the rainiest hour); total: mm in the period
  let rateCols = RATE.map(() => '#888'), fieldCols = rateCols;

  // Coast, lakes and a few towns for orientation (lat, lon). Hand-drawn at about 1 km, ample for a 25 km grid.
  const COAST = [[33.625, 35.41], [33.56, 35.37], [33.4, 35.26], [33.27, 35.19], [33.12, 35.14], [33.09, 35.105], [33.01, 35.09], [32.93, 35.07],
    [32.86, 35.07], [32.8, 35.04], [32.82, 35.0], [32.835, 34.955], [32.75, 34.95], [32.69, 34.935], [32.61, 34.915], [32.5, 34.89], [32.45, 34.87],
    [32.33, 34.845], [32.17, 34.795], [32.08, 34.765], [32.05, 34.75], [31.93, 34.69], [31.8, 34.63], [31.67, 34.55], [31.61, 34.51],
    [31.52, 34.43], [31.42, 34.34], [31.35, 34.28], [31.29, 34.22], [31.23, 34.12], [31.17, 33.875]];
  const GULF = [[29.375, 34.83], [29.49, 34.895], [29.54, 34.93], [29.555, 34.955], [29.53, 35.0], [29.375, 34.975]];
  const KINNERET = [[32.905, 35.6], [32.87, 35.65], [32.8, 35.645], [32.72, 35.6], [32.71, 35.575], [32.79, 35.52], [32.86, 35.535]];
  const DEAD_SEA = [[31.77, 35.56], [31.7, 35.47], [31.55, 35.4], [31.45, 35.39], [31.25, 35.4], [31.08, 35.43], [31.1, 35.46], [31.27, 35.45],
    [31.4, 35.53], [31.55, 35.58], [31.7, 35.59]];
  // [name, lat, lon, east, minor]: east = label east of the dot; minor = only on a large map (one map, not the grid of six)
  const TOWNS = [['חיפה', 32.79, 34.99], ['תל אביב', 32.08, 34.78], ['ירושלים', 31.77, 35.21], ['באר שבע', 31.25, 34.79], ['אילת', 29.56, 34.95], ['טבריה', 32.79, 35.53, 1],
    ['נהריה', 33.01, 35.1, 1, 1], ['קריית שמונה', 33.21, 35.57, 1, 1], ['צפת', 32.96, 35.5, 1, 1], ['עפולה', 32.61, 35.29, 1, 1], ['נתניה', 32.32, 34.86, 0, 1],
    ['אשדוד', 31.8, 34.65, 0, 1], ['אשקלון', 31.67, 34.57, 0, 1], ['ערד', 31.26, 35.21, 1, 1], ['דימונה', 31.07, 35.03, 1, 1], ['מצפה רמון', 30.61, 34.8, 1, 1]];

  M.init = function () {
    const css = getComputedStyle(document.documentElement);
    rateCols = RATE.map(([, v]) => css.getPropertyValue(v).trim() || '#888');
    // on the map the field is translucent so the coast shows through, drizzle more so: it covers wide areas
    const hexA = (h, a) => /^#[0-9a-f]{6}$/i.test(h) ? `rgba(${[1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)).join(',')},${a})` : h;
    fieldCols = rateCols.map((c, i) => hexA(c, i ? .8 : .45));
    R.$('#tab-map').addEventListener('click', e => {
      // a small map in the side-by-side view opens large on click
      const small = e.target.closest('.mapgrid .mapp');
      const p = e.target.closest('[data-period]'), s = e.target.closest('[data-step]'), md = e.target.closest('[data-mode]'),
        go = e.target.closest('[data-go]'),
        button = e.target.closest('[data-view]');
      if (button || small) {
        // Keep the selector in place when switching between maps of different heights.
        const top = button?.getBoundingClientRect().top;
        view = button ? button.dataset.view : small.querySelector('canvas').dataset.k;
        store(VIEW_KEY, view);
        if (view === 'radar') rIdx = radar.past.length - 1;
        render();
        if (button) {
          const selected = R.$('.map-views [aria-pressed="true"]');
          window.scrollBy(0, selected.getBoundingClientRect().top - top);
          selected.focus({ preventScroll: true });
        }
        return;
      }
      const rs = e.target.closest('[data-rstep]'), rg = e.target.closest('[data-rgo]');
      if (rg && rg.dataset.rgo === 'country') { local = false; render(); }
      if (rg && rg.dataset.rgo === 'local') {
        local = true; camera = null;
        if (street) street.map.setView(locationPoint(), localZoom(street.map), { animate: false });
        else render();
      }
      if (rs) { stopR(); rIdx = Math.max(0, Math.min(rFrames().length - 1, rIdx + +rs.dataset.rstep)); drawRadar(); }
      if (rg && rg.dataset.rgo === 'now') { stopR(); rIdx = radar.past.length - 1; drawRadar(); }
      if (rg && rg.dataset.rgo === 'play') rTimer ? stopR() : playR();
      if (md) { mode = md.dataset.mode; store(MODE_KEY, mode); render(); }
      if (p) { period = +p.dataset.period; start = clamp(start); render(); }
      if (s) { stop(); start = clamp(start + STEP[period] * +s.dataset.step); update(); }
      if (go && go.dataset.go === 'now') { stop(); start = clamp(nowIdx()); update(); }
      if (go && go.dataset.go === 'play') timer ? stop() : play();
    });
    R.$('#tab-map').addEventListener('input', e => {
      if (e.target.id === 'map-slider') { stop(); start = clamp(+e.target.value); update(); }
      if (e.target.id === 'radar-slider') { stopR(); rIdx = +e.target.value; drawRadar(); }
    });
    window.addEventListener('resize', () => { if (R.currentTab === 'map' && data) draw(); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && R.currentTab === 'map') M.show(); });
    R.onLoc(() => {
      camera = null; local = true;
      if (R.currentTab === 'map' && data) view === 'radar' ? render() : draw();
    });
  };

  /* The grid is rebuilt every 3 hours and the gauges every 20 minutes, while an installed app can stay open for
     days, so the files are fetched again once they are older than FRESH. The old maps stay on screen meanwhile. */
  const FRESH = 15 * 60e3;
  M.show = async function () {
    if (!R.state.loc) return;
    const out = R.$('#map-out');
    if (data) { render(); refreshRadar(); }
    if ((data && Date.now() - data.at < FRESH) || loading) return;
    if (!data) out.innerHTML = R.loading('טוען מפות גשם…');
    loading = Promise.all([
      Promise.all(R.CORE_MODELS.map(m => R.fetchJSON(BASE + m.id + '.json', { ttl: FRESH }).then(j => [m, j]).catch(() => [m, null]))),
      R.fetchJSON(BASE + 'gauges.json', { ttl: FRESH }).catch(() => null),
      R.radar.load()]);
    let res, g, rd;
    try { [res, g, rd] = await loading; } finally { loading = null; }
    radar = rd;
    const ok = res.filter(([, j]) => j);
    if (!ok.length) { if (!data) out.innerHTML = R.errorBox('מפות הגשם זמינות רק באתר numbersguys.com/weather.'); return; }
    // Keep the hours the user was looking at, unless that was "now", which has moved on.
    const keep = data && when() !== 'now' ? data.t0 + start : null;
    ok.forEach(([, j]) => { if (j.enc === 'rle10' && !j._dec) { j.p = j.p.map(unrle); j._dec = true; } });
    const t0 = Math.min(...ok.map(([, j]) => hours(j.time0)));
    data = { t0, at: Date.now(), models: ok.map(([m, j]) => ({ m, j, off: hours(j.time0) - t0, n: j.p[0].length })), issued: ok[0][1].issued };
    data.max = Math.max(...data.models.map(x => x.off + x.n)) - 1;   // last hour index with a value
    gauges = g && g.st && g.st.length ? { off: hours(g.time0) - t0, st: g.st } : null;
    // A remembered single map is a position in the list, which is shorter when a model's file failed to load.
    if (!views().some(([k]) => k === view)) view = window.innerWidth < 700 ? 'median' : 'all';
    if (view === 'radar') rIdx = radar.past.length - 1;
    start = clamp(keep != null ? keep - t0 : nowIdx());
    if (R.currentTab === 'map') render();
  };

  /* server/grid-collect.py compacts each series: n >= 0 -> n tenths of a mm; -k -> k dry hours; null -> no value */
  const unrle = arr => { const out = []; for (const v of arr) { if (v == null) out.push(null); else if (v < 0) for (let i = 0; i < -v; i++) out.push(0); else out.push(v / 10); } return out; };
  /* hours since 1970 for a local "YYYY-MM-DDTHH:00" key, treated as naive (an hour's gap or overlap at a clock change) */
  const hours = k => Date.parse(k.slice(0, 13) + ':00:00Z') / 36e5;
  const keyOf = h => new Date((data.t0 + h) * 36e5).toISOString().slice(0, 13);
  /* The shown window covers the hours ENDING at start+1 .. start+period (hour index h = the hour ending at t0+h).
     nowIdx: the window whose first hour is the one in progress. */
  const nowIdx = () => hours(R.todayStr() + 'T' + String(R.nowHour()).padStart(2, '0') + ':00') - data.t0;
  const snap = h => { const st = STEP[period]; return h - (((data.t0 + h) % st) + st) % st; };   // 3- and 6-hour blocks start at 00, 03 / 00, 06 … local
  const lo = () => { const h = snap(0); return h < 0 ? h + STEP[period] : h; };
  const hi = () => snap(data.max - period);
  const clamp = h => Math.max(lo(), Math.min(snap(h), hi()));
  const when = () => { const n = nowIdx(); return start + period <= n ? 'past' : start >= n ? 'future' : 'now'; };

  /* one model at grid point i over the window: the rainiest hour (rate) or the total (total); null if any hour is missing */
  function value(series, off) {
    let t = 0, mx = 0;
    for (let k = start + 1; k <= start + period; k++) {
      const v = series[k - off];
      if (v == null) return null;
      t += v; if (v > mx) mx = v;
    }
    return mode === 'rate' ? mx : t;
  }

  function play() {
    if (start >= hi()) start = lo();
    timer = setInterval(() => {
      if (R.currentTab !== 'map' || start >= hi()) { stop(); return; }
      start = clamp(start + STEP[period]); update();
    }, 700);
    playBtn();
  }
  function stop() { if (timer) { clearInterval(timer); timer = null; playBtn(); } }
  function playBtn() {
    const b = R.$('#map-play'); if (!b) return;
    b.textContent = timer ? '⏸' : '▶'; b.setAttribute('aria-label', timer ? 'עצירה' : 'הפעלה'); b.classList.toggle('on', !!timer);
  }

  function label() {
    const a = keyOf(start), b = keyOf(start + period);
    const day = s => R.esc(R.dayLabel(s.slice(0, 10))), h = s => +s.slice(11, 13);
    R.$('#map-when').innerHTML = a.slice(0, 10) === b.slice(0, 10) || h(b) === 0
      ? `${day(a)} · ${R.range(h(a), h(b) || 24)}` : `${day(a)} <span dir="ltr">${R.hh(h(a))}</span> עד ${day(b)} <span dir="ltr">${R.hh(h(b))}</span>`;
    const w = when();
    const tag = R.$('#map-tag');
    tag.className = 'map-tag ' + w;
    tag.textContent = w === 'past' ? 'מה ירד' : w === 'now' ? 'עכשיו' : 'תחזית';
  }

  /* where "now" falls on the slider, as a share of its length */
  const nowPct = () => Math.max(0, Math.min(100, (nowIdx() - lo()) / Math.max(1, hi() - lo()) * 100));

  function legend() {
    if (view === 'agree') return '';
    if (rateOn()) return `<div class="legend map-legend"><span class="muted">${period > 1 ? 'השעה הכי גשומה, ' : ''}מ״מ לשעה:</span>${RATE.map(([v, , t], i) =>
      `<span><i style="background:${rateCols[i]}"></i>${t} <small class="muted" dir="ltr">${RATE[i + 1] ? v + '–' + RATE[i + 1][0] : v + '+'}</small></span>`).join('')}</div>`;
    return `<div class="legend map-legend"><span class="muted">סה״כ מ״מ ב${PERIODS[period]}:</span>${TOTAL.map(([v, c], i) =>
      `<span><i style="background:${c}"></i>${v}${TOTAL[i + 1] ? '–' + TOTAL[i + 1][0] : '+'}</span>`).join('')}</div>`;
  }

  function render() {
    stop(); stopR();
    if (street) { street.map.remove(); street = null; }
    if (view === 'radar') { renderRadar(); return; }
    const out = R.$('#map-out');
    out.innerHTML = `
      <div class="map-ctl">
        <div class="seg" role="group" aria-label="משך">${Object.entries(PERIODS).map(([k, t]) =>
          `<button type="button" data-period="${k}" class="${+k === period ? 'on' : ''}" aria-pressed="${+k === period}">${t}</button>`).join('')}</div>
        ${period > 1 ? `<div class="seg" role="group" aria-label="מה מוצג">${[['rate', 'עוצמה לשעה'], ['total', 'סה״כ מ״מ']].map(([k, t]) =>
          `<button type="button" data-mode="${k}" class="${k === mode ? 'on' : ''}" aria-pressed="${k === mode}">${t}</button>`).join('')}</div>` : ''}
        <button type="button" class="chip" data-go="now">עכשיו</button>
      </div>
      <div class="map-time">
        <button type="button" class="chip" id="map-play" data-go="play" aria-label="הפעלה">▶</button>
        <button type="button" class="chip" data-step="-1" aria-label="מוקדם יותר">→</button>
        <span class="map-now"><b id="map-when"></b> <span id="map-tag" class="map-tag"></span></span>
        <button type="button" class="chip" data-step="1" aria-label="מאוחר יותר">←</button>
      </div>
      <div class="map-tl">
        <input type="range" id="map-slider" min="${lo()}" max="${hi()}" step="${STEP[period]}" value="${start}" aria-label="זמן">
        <div class="map-axis" aria-hidden="true"><i style="width:${nowPct()}%"></i><b style="inset-inline-start:${nowPct()}%"></b>
          <span>מה ירד</span><span>תחזית</span></div>
      </div>
      ${view === 'all' ? `<div class="mapgrid">${data.models.map((x, k) => fig(k, `<b>${R.esc(x.m.he)}</b> <small>${R.esc(x.m.code)}</small>`)).join('')}
        ${fig('agree', `<b>כמה מסכימים</b> <small>${agreeText()}</small>`, 'agree')}</div>`
        : `<div class="mapone">${fig(view, caption(view), view === 'agree' ? 'agree' : '')}</div>`}
      ${viewChips()}
      ${legend()}
      ${view === 'agree' || view === 'all' ? `<div class="legend map-legend"><span class="muted">כמה מודלים צופים גשם:</span>${AGREE.slice(1).map((c, i) =>
        `<span><i style="background:${c}"></i>${i + 1}</span>`).join('')}</div>` : ''}
      <p class="muted small" id="map-gnote"></p>
      ${view === 'all' ? '<p class="muted small">לחיצה על מפה מציגה אותה בגדול.</p>' : ''}
      ${view === 'median' ? '<p class="muted small">חציון: בכל נקודה, הכמות האמצעית מבין חמשת המודלים. היא לא מושפעת ממודל אחד קיצוני, ולכן מתאימה כמפה אחת.</p>' : ''}
      <p class="muted small">בשעות שעברו, המפה מראה מה שהמודלים חישבו בשעות הראשונות של כל ריצה, הכי קרוב למה שירד ברשת שלהם. בשעות הבאות היא מראה את התחזית.
        רשת של כ-25 ק״מ, כמו הרזולוציה של המודלים הגלובליים, ולכן מקלחת מקומית לא תופיע. המפות עודכנו ב-${R.esc(new Date(data.issued).toLocaleTimeString('he-IL', { timeZone: R.TZ, hour: '2-digit', minute: '2-digit' }))}.
        ◎ = המקום שבחרתם. מקור: Open-Meteo${gauges ? ', ומדי הגשם של השירות המטאורולוגי' : ''}.</p>`;
    update();
  }

  function update() { label(); draw(); }
  const rateOn = () => mode === 'rate' || period === 1;   // one hour: the rate and the total are the same number

  const agreeText = () => rateOn() ? `גשם קל ומעלה${period > 1 ? ' בשעה כלשהי' : ''}` : `≥${AGREE_MM} מ״מ`;
  const viewChips = () => `<div class="map-views" role="group" aria-label="איזו מפה">${views().map(([k, t]) =>
    `<button type="button" class="chip${k === view ? ' on' : ''}" data-view="${k}" aria-pressed="${k === view}">${t}</button>`).join('')}</div>`;
  const views = () => [['median', 'חציון המודלים'], ...(radar ? [['radar', 'מכ״ם']] : []), ...data.models.map((x, k) => [String(k), x.m.he]), ['agree', 'כמה מסכימים'], ['all', 'כל המפות']];
  const caption = v => v === 'median' ? '<b>חציון חמשת המודלים</b>' : v === 'agree' ? `<b>כמה מודלים צופים גשם</b> <small>${agreeText()}</small>`
    : `<b>${R.esc(data.models[+v].m.he)}</b> <small>${R.esc(data.models[+v].m.code)}</small>`;
  const fig = (k, cap, cls = '') => `<figure class="mapp ${cls}"${view === 'all' ? ' title="לחיצה: הצגה בגדול"' : ''}><figcaption>${cap}</figcaption><canvas data-k="${k}"></canvas></figure>`;
  const median = a => { const s = a.filter(v => v != null).sort((x, y) => x - y); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

  /* gauges with a value for every hour of the window (only once it has passed): [lat, lon, value] */
  function gaugeVals() {
    if (!gauges || when() !== 'past') return [];
    return gauges.st.map(([, la, lo, r]) => [la, lo, value(r, gauges.off)]).filter(g => g[2] != null);
  }

  function draw() {
    if (view === 'radar') { drawRadar(); return; }
    const slider = R.$('#map-slider'); if (slider) slider.value = start;
    const grids = data.models.map(x => x.j.lats.flatMap((_, a) => x.j.lons.map((_, b) => value(x.j.p[a * x.j.lons.length + b], x.off))));
    const gv = gaugeVals();
    const note = R.$('#map-gnote');
    if (note) note.innerHTML = gv.length && view !== 'agree'
      ? `<span class="gdot"></span> עיגולים: מה שנמדד ב-${gv.length} מדי גשם של השירות המטאורולוגי${view === 'all' ? ' (במפה הגדולה)' : ''}. עיגול ריק: יבש.`
      : gauges && when() !== 'past' && view !== 'agree' ? 'מדי הגשם מופיעים במפה כשהשעות שנבחרו כבר עברו.' : '';
    const thr = rateOn() ? AGREE_RATE : AGREE_MM;
    R.$$('#map-out canvas').forEach(cv => {
      const k = cv.dataset.k;
      const vals = k === 'agree'
        ? grids[0].map((_, i) => { const av = grids.filter(g => g[i] != null); return av.length ? av.filter(g => g[i] >= thr).length : null; })
        : k === 'median' ? grids[0].map((_, i) => median(grids.map(g => g[i])))
        : grids[+k];
      const one = cv.closest('.mapone');
      if (one) fitCountryMap(cv, one);
      paint(cv, vals, k === 'agree', one && k !== 'agree' ? gv : []);
    });
  }

  function fitCountryMap(cv, container) {
    // Leave room for the sticky tabs, time controls, caption and figure padding.
    const above = cv.getBoundingClientRect().top - R.$('#map-out .map-time').getBoundingClientRect().top;
    const height = window.innerHeight - R.$('.tabs').offsetHeight - above - 20;
    cv.style.width = Math.round(Math.min(container.clientWidth - 14, 460, Math.max(140, height * ASPECT))) + 'px';
  }

  function color(v, agree, solid) {
    if (v == null) return null;
    if (agree) return AGREE[Math.min(5, v)];
    let c = null;
    if (rateOn()) RATE.forEach(([t], i) => { if (v >= t) c = (solid ? rateCols : fieldCols)[i]; });
    else for (const [t, col] of TOTAL) if (v >= t) c = col;
    return c;
  }

  function paint(cv, vals, agree, gv) {
    const { lats, lons } = data.models[0].j;
    base(cv, gv, (g, W, H) => {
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
    });
  }

  /* The map under and over a rain field: land and sea, then field(g, W, H), then the coast, towns, gauges gv and
     the chosen place. */
  function base(cv, gv, field) {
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
    field(g, W, H);
    // outlines
    g.strokeStyle = 'rgba(203,213,225,.75)'; g.lineWidth = 1;
    poly(COAST, false); g.stroke(); poly(GULF, true); g.stroke();
    g.fillStyle = '#0a1322';
    for (const lake of [KINNERET, DEAD_SEA]) { poly(lake, true); g.fill(); g.stroke(); }
    // towns
    const small = W < 140;
    const P = R.state.loc;
    const near = (la, lo) => !small && P && P.name && Math.hypot(X(lo) - X(P.lon), Y(la) - Y(P.lat)) < 30;
    g.font = `${small ? 9 : 11}px Heebo, sans-serif`; g.textAlign = 'right'; g.direction = 'rtl';
    const big = W >= 260;
    for (const [name, la, lo, east, minor] of TOWNS) {
      if (minor && !big) continue;
      g.fillStyle = 'rgba(226,232,240,.9)'; g.beginPath(); g.arc(X(lo), Y(la), 1.6, 0, 7); g.fill();
      if (small && (name === 'טבריה' || name === 'אילת')) continue;
      if (near(la, lo)) continue;   // the chosen place's own label goes there
      g.textAlign = east ? 'left' : 'right';
      g.strokeStyle = 'rgba(10,19,34,.8)'; g.lineWidth = 3; g.strokeText(name, X(lo) + (east ? 4 : -4), Y(la) + 4);
      g.fillText(name, X(lo) + (east ? 4 : -4), Y(la) + 4);
    }
    // rain gauges: what was measured, in the same colours; an empty ring where it was dry
    for (const [la, lo, v] of gv) {
      const c = color(v, false, true);
      g.beginPath(); g.arc(X(lo), Y(la), 4, 0, 7);
      if (c) { g.fillStyle = c; g.fill(); g.strokeStyle = '#0b1220'; g.lineWidth = 1.5; g.stroke(); }
      else { g.strokeStyle = 'rgba(226,232,240,.7)'; g.lineWidth = 1.2; g.stroke(); }
    }
    // the chosen place: a target ring, unlike the town and gauge dots, with its name on the large maps
    const L = R.state.loc;
    if (L && L.lat >= BOX.s && L.lat <= BOX.n && L.lon >= BOX.w && L.lon <= BOX.e) {
      const x = X(L.lon), y = Y(L.lat), r = small ? 5 : 8;
      g.lineWidth = small ? 3.5 : 5; g.strokeStyle = 'rgba(11,18,32,.85)';
      g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke();
      g.lineWidth = small ? 1.8 : 2.5; g.strokeStyle = '#ffffff';
      g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke();
      g.fillStyle = '#ffffff'; g.beginPath(); g.arc(x, y, small ? 1.6 : 2.5, 0, 7); g.fill();
      if (!small && L.name) {
        g.font = '700 13px Heebo, sans-serif'; g.textAlign = 'right';
        g.strokeStyle = 'rgba(10,19,34,.9)'; g.lineWidth = 4; g.strokeText(L.name, x - r - 4, y - r);
        g.fillStyle = '#ffffff'; g.fillText(L.name, x - r - 4, y - r);
      }
    }
  }

  /* ---------- the rain radar view ---------- */
  // the second hour (every 15 minutes) only while the two-hour forecasts have been doing well (R.radar.longOk)
  const rFrames = () => [...radar.past.map(f => ({ f, k: 'past', lead: 0 })), ...radar.fc.map((f, i) => ({ f, k: 'fc', lead: (i + 1) * radar.step })),
    ...(R.radar.longOk(radar) ? radar.fc2.map(f => ({ f, k: 'fc', lead: f.lead })) : [])];
  function refreshRadar() {
    R.radar.load().then(r => {
      const old = radar; radar = r;
      if ((r && r.time) === (old && old.time) || !data || R.currentTab !== 'map') return;
      if (view === 'radar') { if (!r) view = window.innerWidth < 700 ? 'median' : 'all'; else rIdx = r.past.length - 1; render(); }
      else if (!!r !== !!old) render();   // the radar chip comes or goes
    });
  }
  const locationPoint = () => [R.state.loc.lat, R.state.loc.lon];
  function localZoom(map) {
    // Use the latest observation only. Playback and slider changes never move the map.
    const point = locationPoint(), latest = radar.past[radar.past.length - 1];
    const nearby = [15, 25, 35].find(km =>
      R.radar.disc(radar, latest, ...point, km).some(level => R.radar.rate(radar, level) >= RATE[0][0]));
    // Keep 5 km beyond the rain and fall back to a regional view on dry days.
    const radiusKm = nearby ? nearby + 5 : 20;
    return map.getBoundsZoom(L.latLng(point).toBounds(radiusKm * 2000));
  }
  function openStreetRadar() {
    const { n, s, w, e } = radar.grid, bounds = [[s, w], [n, e]];
    const point = locationPoint();
    const map = L.map('street-radar', { maxZoom: 15, minZoom: 6, zoomSnap: .25, attributionControl: false });
    map.setView(camera ? camera.center : point, camera ? camera.zoom : localZoom(map));
    map.on('moveend', () => { camera = { center: map.getCenter(), zoom: map.getZoom() }; });
    L.control.attribution({ prefix: false }).addTo(map);
    L.control.scale({ imperial: false }).addTo(map);
    const warning = R.$('#street-warning');
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
      referrerPolicy: 'strict-origin-when-cross-origin'
    }).on('tileerror', () => { warning.hidden = false; }).addTo(map);
    // Shade areas beyond the radar grid so missing coverage cannot be mistaken for dry weather.
    L.polygon([[[-85, -180], [85, -180], [85, 180], [-85, 180]],
      [[s, w], [n, w], [n, e], [s, e]]], { stroke: false, fillColor: '#16233b', fillOpacity: .5, interactive: false }).addTo(map);
    const ring = L.circle(point, { color: '#182338', weight: 2, dashArray: '5 5', fill: false, interactive: false });
    L.circleMarker(point, { radius: 8, color: '#122139', weight: 3, fillColor: '#fff', fillOpacity: 1, interactive: false }).addTo(map);
    L.circleMarker(point, { radius: 4, stroke: false, fillColor: '#1565db', fillOpacity: 1, interactive: false }).addTo(map);
    street = { map, bounds, ring, image: null };
  }

  function paintStreetRadar({ f, lead }) {
    const { map, bounds, ring } = street;
    if (street.frame === f) return;
    street.frame = f;
    // Both grids use Web Mercator. One pixel per radar cell keeps its actual footprint at every zoom.
    const cv = document.createElement('canvas');
    cv.width = radar.grid.nx; cv.height = radar.grid.ny;
    const ctx = cv.getContext('2d'), cells = R.radar.cells(f);
    const colors = radar.levels.map((_, i) => {
      const rate = R.radar.rate(radar, i + 1);
      return rateCols[RATE.filter(([min]) => rate >= min).length - 1];
    });
    cells.forEach((level, i) => {
      if (!colors[level - 1]) return;
      ctx.globalAlpha = colors[level - 1] === rateCols[0] ? .65 : 1;
      ctx.fillStyle = colors[level - 1];
      ctx.fillRect(i % cv.width, Math.floor(i / cv.width), 1, 1);
    });
    const url = cv.toDataURL();
    if (street.image) street.image.setUrl(url);
    else street.image = L.imageOverlay(url, bounds, { className: 'radar-cells' }).addTo(map);
    street.image.setOpacity(Math.max(.32, .62 - lead / 300));
    if (lead) ring.setRadius(R.radar.reach(lead, R.radar.spread(radar, R.state.loc)) * 1000).addTo(map);
    else ring.remove();
  }

  function renderRadar() {
    const covered = R.radar.cell(radar.grid, ...locationPoint()) >= 0;
    const nearby = local && window.L && covered;
    const fr = rFrames(), ni = radar.past.length - 1, pct = ni / Math.max(1, fr.length - 1) * 100;
    R.$('#map-out').innerHTML = `
      ${window.L && covered ? `
        <div class="map-ctl">
          <button class="chip${nearby ? ' on' : ''}" data-rgo="local">◎ מרכז על ${R.esc(R.state.loc.name)}</button>
          <button class="chip${nearby ? '' : ' on'}" data-rgo="country">כל הארץ</button>
          <span class="muted small">כל תא מכ״ם מכסה כ־2.5 × 2.5 ק״מ</span>
        </div>` : covered ? '' : '<p class="small">המיקום שנבחר מחוץ לטווח המכ״ם. מוצגת מפת כל הארץ.</p>'}
      <div class="map-ctl"><span class="muted small">שעה אחורה ו${R.radar.longOk(radar) ? 'שעתיים קדימה (השעה השנייה כל רבע שעה)' : 'שעה קדימה, כל 5 דקות'}</span>
        <button type="button" class="chip" data-rgo="now">עכשיו</button></div>
      <div class="map-time">
        <button type="button" class="chip" id="radar-play" data-rgo="play" aria-label="הפעלה">▶</button>
        <button type="button" class="chip" data-rstep="-1" aria-label="מוקדם יותר">→</button>
        <span class="map-now"><b id="radar-when"></b> <span id="radar-tag" class="map-tag"></span></span>
        <button type="button" class="chip" data-rstep="1" aria-label="מאוחר יותר">←</button>
      </div>
      <div class="map-tl">
        <input type="range" id="radar-slider" min="0" max="${fr.length - 1}" step="1" value="${rIdx}" aria-label="זמן">
        <div class="map-axis" aria-hidden="true"><i style="width:${pct}%"></i><b style="inset-inline-start:${pct}%"></b>
          <span>המכ״ם</span><span>הערכה</span></div>
      </div>
      ${nearby ? `<div id="street-radar" dir="ltr" role="region" aria-label="מפת גשם מקומית"></div>` :
        `<div class="mapone">${fig('radar', '<b>מכ״ם הגשם</b> <small>השירות המטאורולוגי</small>')}</div>`}
      ${viewChips()}
      ${nearby ? '<div id="street-warning" class="small" hidden>חלק ממפת הרחובות לא נטען. אפשר לעבור למפת כל הארץ.</div>' : ''}
      <div class="legend map-legend"><span class="muted">מ״מ לשעה:</span>${RATE.map(([v, , t], i) =>
        `<span><i style="background:${rateCols[i]}"></i>${t} <small class="muted" dir="ltr">${RATE[i + 1] ? v + '–' + RATE[i + 1][0] : v + '+'}</small></span>`).join('')}</div>
      <p class="muted small">עד ${R.esc(radar.time.slice(11))}: מכ״ם הגשם של השירות המטאורולוגי, כל 5 דקות, ברשת של כ-2.5 ק״מ.
        אחרי זה: הערכה של האתר, שמזיזה את הגשם האחרון לפי תנועת העננים ברבע השעה האחרונה${radar.motion && radar.motion.kmh >= 5 ? ` (כ-${radar.motion.kmh} קמ״ש)` : ''}.
        היא לא רואה גשם שנוצר או נחלש בדרך, ולכן סבירה לחצי שעה וגסה יותר לשעה. ככל שמתרחקים, הגשם מוצג חיוור יותר,
        והעיגול המקווקו סביב המקום מראה כמה רחוק ההערכה עלולה לטעות במיקום. ${nearby ? 'הנקודה הכחולה מסמנת את המקום שבחרתם. השטח הכהה מחוץ לטווח המכ״ם. הזום אינו מוסיף דיוק למדידה.' : 'החץ מראה לאן נע הגשם. ◎ = המקום שבחרתם.'}
        ${R.radar.longOk(radar) ? 'השעה השנייה מוצגת כי בשעה האחרונה ההערכות לשעתיים קדימה פגעו טוב. ' : ''}השירות המטאורולוגי אינו אחראי להערכה הזאת.</p>`;
    if (nearby) openStreetRadar();
    drawRadar();
  }
  function drawRadar() {
    const fr = rFrames(), ni = radar.past.length - 1, cur = fr[rIdx];
    if (!cur) return;
    const slider = R.$('#radar-slider'); if (slider) slider.value = rIdx;
    const when = R.$('#radar-when'), tag = R.$('#radar-tag');
    if (when) when.innerHTML = `<span dir="ltr">${R.esc(cur.f.t.slice(11))}</span>`;
    if (tag) {
      const k = rIdx < ni ? 'past' : rIdx === ni ? 'now' : 'future';
      tag.className = 'map-tag ' + k;
      tag.textContent = k === 'past' ? 'מכ״ם' : k === 'now' ? 'המכ״ם האחרון' : `הערכה${cur.lead > 60 ? ' גסה' : ''}, +${cur.lead} דק׳`;
    }
    if (street) { paintStreetRadar(cur); return; }
    const cv = R.$('#map-out canvas'); if (!cv) return;
    fitCountryMap(cv, cv.closest('.mapone'));
    const G = radar.grid, u = R.radar.cells(cur.f), m = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
    const mn = m(G.n), ms = m(G.s);
    const lead = cur.lead;
    base(cv, [], (g, W, H) => {
      const step = 2;
      g.globalAlpha = lead ? Math.max(0.35, 1 - lead / 150) : 1;   // the further ahead, the fainter
      for (let py = 0; py < H; py += step) {
        const lat = BOX.n - (py + step / 2) / H * (BOX.n - BOX.s);
        const cy = Math.floor((mn - m(lat)) / (mn - ms) * G.ny); if (cy < 0 || cy >= G.ny) continue;
        for (let px = 0; px < W; px += step) {
          const cx = Math.floor((BOX.w + (px + step / 2) / W * (BOX.e - BOX.w) - G.w) / (G.e - G.w) * G.nx);
          if (cx < 0 || cx >= G.nx) continue;
          const lv = u[cy * G.nx + cx]; if (!lv) continue;
          const v = R.radar.rate(radar, lv);
          let c = null; RATE.forEach(([t], i) => { if (v >= t) c = fieldCols[i]; });
          if (c) { g.fillStyle = c; g.fillRect(px, py, step, step); }
        }
      }
      g.globalAlpha = 1;
    });
    // over the map: how far off the forecast may be around the chosen place, and which way the rain moves
    const g = cv.getContext('2d'), W = cv.clientWidth, H = W / ASPECT;
    const X = lon => (lon - BOX.w) / (BOX.e - BOX.w) * W, Y = lat => (BOX.n - lat) / (BOX.n - BOX.s) * H, kmPx = H / ((BOX.n - BOX.s) * 111.2);
    const L = R.state.loc;
    if (lead && L) {
      g.setLineDash([4, 3]); g.lineWidth = 1.5; g.strokeStyle = 'rgba(255,255,255,.85)';
      g.beginPath(); g.arc(X(L.lon), Y(L.lat), R.radar.reach(lead, R.radar.spread(radar, R.state.loc)) * kmPx, 0, 7); g.stroke(); g.setLineDash([]);
    }
    const M = radar.motion;
    if (M && M.kmh >= 5) {
      const a = M.dir * Math.PI / 180, cx = 34, cy = 30, len = 18, dx = Math.sin(a) * len, dy = -Math.cos(a) * len;
      g.strokeStyle = '#ffffff'; g.fillStyle = '#ffffff'; g.lineWidth = 2.5;
      g.beginPath(); g.moveTo(cx - dx, cy - dy); g.lineTo(cx + dx, cy + dy); g.stroke();
      const h = 7, b = Math.atan2(dy, dx);
      g.beginPath(); g.moveTo(cx + dx, cy + dy);
      g.lineTo(cx + dx - h * Math.cos(b - 0.5), cy + dy - h * Math.sin(b - 0.5));
      g.lineTo(cx + dx - h * Math.cos(b + 0.5), cy + dy - h * Math.sin(b + 0.5)); g.closePath(); g.fill();
      g.font = '11px Heebo, sans-serif'; g.textAlign = 'center'; g.direction = 'rtl';
      g.strokeStyle = 'rgba(10,19,34,.9)'; g.lineWidth = 3; g.strokeText(`${M.kmh} קמ״ש`, cx, cy + 34);
      g.fillText(`${M.kmh} קמ״ש`, cx, cy + 34);
    }
  }
  function playR() {
    const last = rFrames().length - 1;
    if (rIdx >= last) rIdx = 0;
    rTimer = setInterval(() => {
      if (R.currentTab !== 'map' || view !== 'radar' || rIdx >= last) { stopR(); return; }
      rIdx++; drawRadar();
    }, 450);
    playBtnR();
  }
  function stopR() { if (rTimer) { clearInterval(rTimer); rTimer = null; playBtnR(); } }
  function playBtnR() {
    const b = R.$('#radar-play'); if (!b) return;
    b.textContent = rTimer ? '⏸' : '▶'; b.setAttribute('aria-label', rTimer ? 'עצירה' : 'הפעלה'); b.classList.toggle('on', !!rTimer);
  }
})(window.R);
