/* Tab 1: live forecast. By default it shows a day (today from the current hour, or a whole later day) in full,
 * and the day after it as a short card; "שעות משלי" switches to the user's own activity windows. */
(function (R) {
  'use strict';
  const F = R.forecast = {};
  let windows = [];
  let mode = 'days';   // days | custom
  let dayIdx = 0;      // days mode: which day is shown in full (0 = today)
  const NDAYS = 7;
  let data = null, loadedFor = null, loading = null;
  let hView = 'rain'; // hourly detail view: rain | temp | feel
  const HVIEWS = { rain: 'גשם', temp: 'טמפרטורה', feel: 'מורגש' };

  function defaultWindow() {
    const h = R.nowHour();
    const today = R.todayStr();
    if (h >= 21) return { date: R.addDays(today, 1), from: 16, to: 21 };
    const from = Math.max(h + 1, 8);
    return { date: today, from: Math.min(from, 20), to: Math.min(Math.max(from + 5, 21), 24) };
  }
  function validWindows(ws) {
    const today = R.todayStr(), last = R.addDays(today, 15);
    return (ws || []).filter(w => w && w.date >= today && w.date <= last && w.from >= 0 && w.to <= 24 && w.to > w.from);
  }

  /** The windows on screen: in days mode the chosen day and the next one; otherwise the user's windows. */
  function dayWin(i) {
    const date = R.addDays(R.todayStr(), i);
    return i === 0 ? { date, from: Math.min(R.nowHour(), 23), to: 24, today: true } : { date, from: 0, to: 24 };
  }
  const shownWindows = () => mode === 'days' ? [dayWin(dayIdx), dayWin(dayIdx + 1)] : windows;

  F.init = function (urlWindows, urlDay) {
    const fromURL = validWindows(urlWindows);
    windows = fromURL.length ? fromURL : validWindows(R.store.get('windows', []));
    if (!windows.length) windows = [defaultWindow()];
    mode = fromURL.length ? 'custom' : R.store.get('fcMode', 'days') === 'custom' ? 'custom' : 'days';
    dayIdx = urlDay != null && urlDay >= 0 && urlDay < NDAYS ? urlDay : R.nowHour() >= 21 ? 1 : 0;
    renderEditor();
    renderDays();
    R.$('#fc-days').addEventListener('click', e => {
      const b = e.target.closest('[data-day],[data-custom]'); if (!b) return;
      if (b.dataset.custom != null) mode = 'custom'; else { mode = 'days'; dayIdx = +b.dataset.day; }
      R.store.set('fcMode', mode);
      renderDays(); renderResults(); R.syncURL();
      if (mode === 'custom') R.$('#win-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    R.$('#add-win').addEventListener('click', () => {
      const lastW = windows[windows.length - 1];
      const d = lastW ? R.addDays(lastW.date, 1) : R.todayStr();
      windows.push({ date: d <= R.addDays(R.todayStr(), 15) ? d : R.todayStr(), from: lastW ? lastW.from : 16, to: lastW ? lastW.to : 21 });
      changed();
    });
    R.$('#fc-refresh').addEventListener('click', () => R.state.loc.live ? R.locate(true) : load(true));
    R.$('#fc-out').addEventListener('click', e => {
      if (e.target.closest('[data-retry-radar]')) { refreshRadar(true); return; }
      const metric = e.target.closest('[data-metric]');
      if (metric) {
        data.metric = metric.dataset.metric;
        const chart = metric.closest('.day-focus');
        chart.querySelectorAll('[data-metric]').forEach(b => b.setAttribute('aria-pressed', b === metric));
        chart.querySelectorAll('[data-series]').forEach(panel => panel.hidden = panel.dataset.series !== metric.dataset.metric);
        return;
      }
      const nd = e.target.closest('[data-next]');
      if (nd) { dayIdx = Math.min(NDAYS - 1, +nd.dataset.next); renderDays(); renderResults(); R.syncURL(); R.$('#fc-days').scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
      const sh = e.target.closest('[data-shift]');
      if (sh) { const w = windows[+sh.dataset.shift]; if (w) { const len = w.to - w.from; w.from = +sh.dataset.f; w.to = w.from + len; changed(); R.toast('החלון הועבר ל-' + R.hh(w.from) + '–' + R.hh(w.to)); } return; }
      const wb = e.target.closest('[data-watch]');
      if (wb) { const w = shownWindows()[+wb.dataset.watch]; if (w && R.watch) R.watch.toggle(w).then(() => renderResults()); return; }
      const o = e.target.closest('[data-btopen]');
      if (o) { const w = shownWindows()[+o.dataset.btopen]; if (w) R.backtest.open(w.date, w.from, w.to); return; }
      const b = e.target.closest('[data-hview]'); if (!b) return;
      hView = b.dataset.hview; renderResults();
    });
    R.$('#fc-out').addEventListener('keydown', e => {
      const nd = e.target.closest && e.target.closest('[data-next]');
      if (nd && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); nd.click(); }
    });
    R.onLoc((loc, force) => {
      invalidate();
      if (R.currentTab === 'forecast') load(force);
    });
    document.addEventListener('visibilitychange', () => refreshRadar(!data?.radar));
    window.addEventListener('online', () => refreshRadar(!data?.radar));
    setInterval(refreshRadar, 30e3);
    pruneTrend();
  };

  async function refreshRadar(force = false) {
    if (document.visibilityState !== 'visible' || R.currentTab !== 'forecast' || !data || loading ||
        R.locating || data.radarPending || mode !== 'days' || dayIdx !== 0) return;
    // Retry a missing first scan promptly, then resume the regular cadence.
    const delay = !data.radar && !data.radarAt ? 30e3 : 4 * 60e3;
    if (!force && Date.now() - (data.radarAt || data.ts) < delay) {
      // A five-minute boundary can pass between requests for a new scan.
      if (data.radar && data.shownSlot !== radarSlot(data.radar)) renderResults();
      return;
    }
    const id = generation;
    data.radarPending = true;
    const button = R.$('[data-retry-radar]');
    if (button) { button.disabled = true; button.textContent = 'טוען…'; }
    const rd = await R.radar.at(R.state.loc, RADAR_WET, true).catch(() => null);
    if (id !== generation) return;
    data.radarPending = false;
    data.radarAt = Date.now();
    // A failed refresh need not discard a still-fresh scan. renderResults checks its age.
    if (rd) data.radar = rd;
    if (R.currentTab === 'forecast' && mode === 'days' && !dayIdx) renderResults();
  }

  function renderDays() {
    const chips = Array.from({ length: NDAYS }, (_, i) => {
      const on = mode === 'days' && i === dayIdx;
      const name = R.esc(R.dayLabel(R.addDays(R.todayStr(), i)).split(' · ')[0]);
      const st = data ? dayStats(i) : null;
      const inner = st ? `<b>${name}</b>${st.icon}<span class="dp ${st.p >= 50 ? 'wetc' : ''}">${st.p == null ? '–' : st.p + '%'}</span><span class="dt" dir="ltr">${st.hi == null ? '' : `${Math.round(st.hi)}°/${Math.round(st.lo)}°`}</span>` : name;
      return `<button type="button" class="chip${st ? ' dchip' : ''}${on ? ' on' : ''}" data-day="${i}" aria-pressed="${on}"${st && st.p != null ? ` title="${st.p}% מהריצות צופות ${R.fmtMM(R.settings.threshold)} מ״מ או יותר${i === 0 ? ' מעכשיו עד חצות' : ''}"` : ''}>${inner}</button>`;
    }).join('') + `<button type="button" class="chip${mode === 'custom' ? ' on' : ''}" data-custom aria-pressed="${mode === 'custom'}">+ שעות משלי</button>`;
    R.$('#fc-days').innerHTML = chips;
    R.$('#win-card').hidden = mode !== 'custom';
  }
  /** For the address bar: the user's windows, or the day shown when it isn't today. */
  F.urlParams = () => mode === 'custom'
    ? { w: windows.map(w => `${w.date}_${w.from}_${w.to}`).join(',') }
    : dayIdx ? { day: String(dayIdx) } : {};

  /* ---------- what changed since the user last looked ----------
   * Each forecast the user sees is kept in this browser (per place and window, at most one every 3 hours), and
   * the model cards show an arrow against the one seen 3 to 30 hours earlier. No extra requests: the models
   * publish new runs 2 to 4 times a day, so a returning user sees which way each one moved. */
  const TREND_MIN = 3 * 36e5, TREND_MAX = 30 * 36e5;
  const trendKey = w => 'trend:' + R.locKey(R.state.loc) + '|' + w.date + '_' + w.from + '_' + w.to;
  function trendBase(w, rows, at) {
    const k = trendKey(w), list = R.store.get(k, []);
    const base = list.filter(x => at - x.at >= TREND_MIN && at - x.at <= TREND_MAX).pop() || null;
    if (!list.length || at - list[list.length - 1].at >= TREND_MIN) {
      const t = {}; rows.forEach(r => { if (r.total != null) t[r.m.id] = +r.total.toFixed(2); });
      if (Object.keys(t).length) R.store.set(k, list.filter(x => at - x.at <= TREND_MAX).concat([{ at, t }]).slice(-8));
    }
    return base;
  }
  function pruneTrend() {
    try {
      const today = R.todayStr();
      Object.keys(localStorage).filter(k => k.startsWith('rn:trend:')).forEach(k => {
        const d = k.split('|')[1]; if (!d || d.slice(0, 10) < today) localStorage.removeItem(k);
      });
    } catch (e) { /* storage off: nothing kept anyway */ }
  }
  const agoText = ms => { const h = Math.round(ms / 36e5); return h < 24 ? `${h} שעות` : 'יום'; };

  /** The driest stretch of the same length on the same day (from 06:00, and not before the coming hour today):
   *  fewest models with rain, then the lowest median. Shown only when it is clearly better than the chosen hours. */
  function bestSlot(w, wi, rows, wet, avail, thr) {
    const len = w.to - w.from;
    if (!wet || len >= 18 || !avail.length) return '';
    const h0 = w.date === R.todayStr() ? Math.max(6, R.nowHour() + 1) : 6;
    let best = null;
    for (let f = h0; f + len <= 24; f++) {
      const tots = avail.map(r => r.ser ? R.sumVals(R.windowVals(r.ser, w.date, f, f + len), true).total : null);
      if (tots.some(v => v == null)) continue;
      const k = tots.filter(v => v >= thr).length, med = R.median(tots);
      if (!best || k < best.k || (k === best.k && med < best.med - 1e-9)) best = { f, k, med };
    }
    if (!best || best.f === w.from) return '';
    const curMed = R.median(avail.map(r => r.total));
    if (!(best.k < wet || (curMed - best.med >= 0.5 && best.med <= curMed / 2))) return '';
    return `<div class="best"><span>💡 <b>${best.k ? 'הכי פחות גשם' : 'יבש'} ${R.esc(R.dayLabel(w.date).split(' · ')[0])} בשעות ${R.range(best.f, best.f + len)}</b>: ` +
      `${best.k} מתוך ${avail.length} מודלים צופים גשם, חציון ${R.fmtMM(best.med)} מ״מ <span class="muted">(בשעות שבחרתם: ${wet} מתוך ${avail.length}, חציון ${R.fmtMM(curMed)})</span></span>` +
      `<button type="button" class="btn ghost sm" data-shift="${wi}" data-f="${best.f}">להעביר את החלון לשם</button></div>`;
  }
  F.show = function () { if (loadedFor !== R.locKey(R.state.loc) + '|' + modelsKey() || Date.now() - data.ts >= 5 * 60e3) load(); else renderResults(); };
  F.getWindows = () => shownWindows();
  F.rerender = () => { if (data) renderResults(); };
  const modelsKey = () => R.activeModels().map(m => m.id).join(',');

  function changed() {
    R.store.set('windows', windows);
    renderEditor();
    renderResults();
    R.syncURL();
  }

  // Quick picks for a window. "next3" is today from the current hour (a window can't cross midnight).
  const PRESETS = [
    { k: 'next3', t: '3 השעות הקרובות' },
    { k: '6-12', t: 'בוקר', h: '6–12' }, { k: '12-17', t: 'צהריים', h: '12–17' },
    { k: '17-23', t: 'ערב', h: '17–23' }, { k: '0-24', t: 'כל היום' }
  ];
  const presetRange = k => {
    if (k === 'next3') { const h = R.nowHour(); return { date: R.todayStr(), from: h, to: Math.min(24, h + 3) }; }
    const [from, to] = k.split('-').map(Number); return { from, to };
  };
  const presetOn = (w, k) => { const p = presetRange(k); return w.from === p.from && w.to === p.to && (!p.date || w.date === p.date); };

  function renderEditor() {
    const today = R.todayStr();
    let dateOpts = d => R.dateRange(today, R.addDays(today, 15)).map(s =>
      `<option value="${s}"${s === d ? ' selected' : ''}>${R.esc(R.dayLabel(s))}</option>`).join('');
    R.$('#win-list').innerHTML = windows.map((w, i) => `
      <div class="win" data-i="${i}">
        <div class="win-top"><b>חלון ${i + 1}</b>
          ${windows.length > 1 ? `<button class="x" data-act="del" aria-label="הסרת חלון ${i + 1}">×</button>` : ''}</div>
        <div class="win-fields">
          <label><span>תאריך</span><select data-f="date">${dateOpts(w.date)}</select></label>
          <label><span>משעה</span><select data-f="from">${R.hourOptions(0, 23, w.from)}</select></label>
          <label><span>עד שעה</span><select data-f="to">${R.hourOptions(1, 24, w.to)}</select></label>
        </div>
        <div class="win-presets" role="group" aria-label="בחירה מהירה של שעות">${PRESETS.map(p =>
          `<button type="button" class="chip${presetOn(w, p.k) ? ' on' : ''}" data-preset="${p.k}" aria-pressed="${presetOn(w, p.k)}">${p.t}${p.h ? ` <small dir="ltr">${p.h}</small>` : ''}</button>`).join('')}</div>
      </div>`).join('');
    R.$$('#win-list .win').forEach(el => {
      const i = +el.dataset.i;
      el.addEventListener('change', e => {
        const f = e.target.dataset.f; if (!f) return;
        const w = windows[i];
        w[f] = f === 'date' ? e.target.value : +e.target.value;
        if (w.to <= w.from) { if (f === 'from') w.to = Math.min(24, w.from + 1); else w.from = Math.max(0, w.to - 1); }
        changed();
      });
      el.querySelectorAll('[data-preset]').forEach(b => b.addEventListener('click', () => {
        Object.assign(windows[i], presetRange(b.dataset.preset)); changed();
      }));
      const del = el.querySelector('[data-act=del]');
      if (del) del.addEventListener('click', () => { windows.splice(i, 1); changed(); });
    });
  }

  let generation = 0;
  function invalidate() {
    generation++;
    data = loadedFor = loading = null;
    R.$('#fc-updated').textContent = '';
    renderDays();
  }
  F.waitForLocation = () => {
    invalidate();
    R.$('#fc-out').innerHTML = R.loading('מאתר מיקום עדכני…');
  };

  async function load(force) {
    if (R.locating) return;
    const loc = R.state.loc;
    const key = R.locKey(loc) + '|' + modelsKey();
    const out = R.$('#fc-out');
    if (!force && loading && loading.key === key) return loading.p;
    const id = ++generation;
    out.innerHTML = R.loading('מושך תחזיות מ-' + R.activeModels().length + ' מודלים…');
    const opt = { force: !!force };
    const p = (async () => {
      const radarRequest = R.radar.at(loc, RADAR_WET, !!force).catch(() => null).then(rd => {
        if (id === generation && rd && mode === 'days' && !dayIdx) {
          out.innerHTML = departure(rd) + out.innerHTML;
        }
        return rd;
      });
      // Optional verification should not delay the initial forecast.
      let checks = null;
      R.checks.load().then(result => {
        checks = result;
        if (result && id === generation && data?.generation === id) {
          data.checks = result;
          renderResults(false);
        }
      });
      const [models, ens, ctx, ims, gauge, warns, google, radar] = await Promise.all([
        R.allSettled(R.activeModels().map(m => [m.id, R.fetchJSON(R.api.forecast(loc, m.fc || m.id), opt)])),
        R.allSettled(R.ENSEMBLES.map(m => [m.id, R.fetchJSON(R.api.ensemble(loc, m.id), opt)])),
        R.fetchJSON(R.api.context(loc), { ...opt, context: true }).catch(() => null),
        R.ims.forecast(loc),
        R.ims.gauge(loc, true),
        R.ims.warnings(loc),
        R.google.forecast(loc),
        radarRequest
      ]);
      if (id !== generation || R.locKey(R.state.loc) + '|' + modelsKey() !== key) return;
      data = { models, ens, ctx, ims, gauge, warns, google, radar, checks, generation:id, at: R.nowTime(), ts: Date.now() };
      loadedFor = key;
      renderResults(!!force);
    })();
    loading = { key, p };
    try { await p; } catch (e) { if (id === generation) out.innerHTML = R.errorBox('שגיאה בטעינת התחזית: ' + e.message); }
    finally { if (id === generation) loading = null; }
  }

  function ensembleProb(json, model, w) {
    if (!json || json._error || !json.hourly) return null;
    const re = new RegExp('^precipitation(_member\\d+)?(_' + model + ')?$');
    const keys = Object.keys(json.hourly).filter(k => re.test(k));
    let yes = 0, n = 0;
    const totals = [];
    keys.forEach(k => {
      const ser = R.series(json, k, '__none__');
      const s = R.sumVals(R.windowVals(ser, w.date, w.from, w.to), true);
      if (s.total == null) return;
      n++; totals.push(s.total); if (s.total >= R.settings.threshold) yes++;
    });
    return n >= 5 ? { p: yes / n, n, totals } : null;
  }

  /** Ensembles in one place: the chance of rain from each centre, then how much rain all their members
   *  pooled give (a single model run can't show how much more rain is plausible, and on a day of heavy
   *  showers the wet end is what matters). */
  function ensBlock(ens) {
    if (!ens.length) return '';
    const n = ens.reduce((a, x) => a + x.r.n, 0);
    const probs = `<span class="ens-t">אנסמבלים <small class="muted">(${n} ריצות)</small></span><span class="muted">ריצות שהגיעו לסף:</span>` +
      ens.map(x => `<span class="ensb"><b>${Math.round(x.r.p * 100)}%</b> ${R.esc(x.e.code)}</span>`).join('');
    const t = ens.flatMap(x => x.r.totals).sort((a, b) => a - b);
    let amt = '';
    if (t.length >= 20) {
      const q = f => t[Math.min(t.length - 1, Math.floor(f * t.length))];
      const lo = q(0.1), mid = q(0.5), hi = q(0.9), max = t[t.length - 1];
      if (hi >= 0.05) amt = `<span class="ens-br"></span><span class="muted">כמה גשם:</span>` +
        `<span>בדרך כלל <b dir="ltr">${R.fmtMM(lo)}–${R.fmtMM(hi)}</b> מ״מ</span><span>חציון <b>${R.fmtMM(mid)}</b></span>` +
        `<span>בתרחיש הגשום ביותר <b class="wetc">${R.fmtMM(max)}</b></span>`;
    }
    return `<div class="ens">${probs}${amt}<span class="muted small imsnote">כל מרכז חיזוי מריץ את המודל עשרות פעמים, כל פעם ממצב התחלתי מעט שונה. האחוז מציין כמה מהריצות הגיעו לסף בחלון${amt ? ', ו״בדרך כלל״ הוא הטווח של 80% מהריצות' : ''}.</span></div>`;
  }

  /* ---------- per hour, from all ensemble members pooled ----------
   * ECMWF ENS and GEFS give 3-hour totals (Open-Meteo spreads them evenly over the hours), ICON EPS gives hours.
   * "Not dry" = at least 0.1 mm in the hour. Typical = the median of the members that have rain in that hour,
   * peak = what 1 member in 10 of those gives or more. */
  const NOT_DRY = 0.1;
  function members() {
    if (data._mem) return data._mem;
    const out = [];
    R.ENSEMBLES.forEach(e => {
      const json = data.ens[e.id];
      if (!json || json._error || !json.hourly) return;
      const re = new RegExp('^precipitation(_member\\d+)?(_' + e.id + ')?$');
      Object.keys(json.hourly).filter(k => re.test(k)).forEach(k => out.push(R.series(json, k, '__none__')));
    });
    return (data._mem = out);
  }
  const quant = (a, f) => { const v = a.slice().sort((x, y) => x - y); return v.length ? v[Math.min(v.length - 1, Math.floor(f * v.length))] : null; };
  /** {p (0..100), typ, peak, src} for each hour of the window; the deterministic models when the ensembles are out. */
  function hourStats(w, rows) {
    const mem = members();
    return Array.from({ length: w.to - w.from }, (_, i) => {
      const h = w.from + i;
      let vals = mem.map(s => s.get(w.date, h)).filter(x => x != null), src = 'ens';
      if (vals.length < 20) { vals = rows.map(r => r.vals[i]).filter(x => x != null); src = 'models'; }
      if (!vals.length) return { p: null, typ: null, peak: null, src };
      const wet = vals.filter(x => x >= NOT_DRY);
      const votes = rows.filter(r => r.vals[i] >= NOT_DRY).length;
      const full = rows.length === 5 && rows.every((r,k) => r.m?.id === R.CORE_MODELS[k].id && Number.isFinite(r.vals[i]) && r.vals[i] >= 0);
      const mask = rows.reduce((m,r,k) => r.vals[i] >= NOT_DRY ? m | (1<<k) : m,0);
      const check = full && data.checks ? R.checks.hourly(data.checks,R.state.loc,w.date,h,votes,data.ts,mask) : null;
      const calibrated = src === 'models' && check?.adjusted != null;
      return { p: calibrated ? check.adjusted : Math.round(100 * wet.length / vals.length), calibrated, check, typ: wet.length ? R.median(wet) : 0,
        peak: wet.length ? (src === 'ens' ? quant(wet, 0.9) : Math.max(...wet)) : 0, src, n: vals.length };
    });
  }
  /** Sky for the icon of one hour (best-match model): cloud cover %, night, thunder. */
  function sky(date, h) {
    const c = data.ctx; if (!c) return {};
    const g = v => { const x = R.series(c, v, ''); return x ? x.get(date, h) : null; };
    const day = g('is_day'), code = g('weather_code');
    return { cloud: g('cloud_cover'), night: day === 0, thunder: code != null && code >= 95 };
  }
  /** For a day chip: % of ensemble members with at least the rain threshold that day (today: from now), and the
   *  observed temperatures where available, otherwise hourly model medians. */
  function dayStats(i) {
    if (!data._days) data._days = {};
    if (data._days[i]?.threshold === R.settings.threshold && data._days[i].from === dayWin(i).from) return data._days[i];
    const w = dayWin(i);
    const ens = R.ENSEMBLES.map(e => ensembleProb(data.ens[e.id], e.id, w)).filter(Boolean);

    const models = R.activeModels();
    const T = [];
    const gauge = w.today ? data.gauge : null;
    for (let h = 0; h < 24; h++) {
      const observed = h < w.from ? gauge?.tser?.get(w.date, h) : h === w.from ? gauge?.now?.t : null;
      T.push(observed ?? R.median(models.map(m => {
        const j = data.models[m.id];
        return j && !j._error ? R.series(j, 'temperature_2m', m.id)?.get(w.date, h) : null;
      })));
    }
    // The latest ten-minute reading can differ from the observation on the hour.
    T.push(gauge?.tser?.get(w.date, w.from));
    const tv = T.filter(Number.isFinite);
    // Icon: the wettest hour of the models' median, the daytime cloud cover, thunder in any hour.
    const md = [];
    for (let h = w.from; h < 24; h++) md.push(R.median(R.activeModels().map(m => { const j = data.models[m.id]; return j && !j._error ? R.series(j, 'precipitation', m.id)?.get(w.date, h) ?? null : null; })));
    const sk = Array.from({ length: 24 }, (_, h) => sky(w.date, h));
    const cl = R.mean(sk.slice(Math.max(w.from, 7), 18).map(x => x.cloud));
    const p = pooledPercent(ens);
    const peak = Math.max(0, ...md.filter(x => x != null));
    const thunder = sk.slice(w.from).some(x => x.thunder);
    const possible = !thunder && p >= 15 && p < 50 && peak < 0.05;
    return (data._days[i] = { p, threshold: R.settings.threshold, from: w.from, hi: tv.length ? Math.max(...tv) : null, lo: tv.length ? Math.min(...tv) : null,
      icon: R.wxIcon({ p: possible ? 0 : p ?? (peak >= 0.05 ? 60 : null), mm: peak, cloud: cl, thunder, possible }, 22) });
  }

  const priorClock = new Intl.DateTimeFormat('he-IL', { timeZone: R.TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  // Only save forecasts from a fresh load. Repainting the radar must not change their timestamp.
  function rememberForecast(w, medT, medA, md, stats) {
    if (mode !== 'days') return;
    const at = data.ts, loc = R.locKey(R.state.loc);
    if (!data.earlier) {
      const saved = R.store.get('earlier', []);
      data.earlier = Array.isArray(saved) ? saved.filter(x => x?.at >= at - 28 * 36e5 && x.at <= at) : [];
      data.savedDays = new Set();
    }
    if (data.savedDays.has(w.date) || Date.now() - at >= 5 * 60e3) return;
    data.savedDays.add(w.date);
    const fresh = [];
    for (let i = 0; i < stats.length; i++) {
      const h = w.from + i, start = R.localToUTC(w.date, h)?.getTime();
      if (start - at > 3 * 36e5) break;
      if (!(start > at)) continue;
      if (![medT[i], medA[i], md[i], stats[i].p].some(Number.isFinite)) continue;
      fresh.push({ loc, start, at, temp: medT[i], feel: medA[i], rain: md[i], chance: stats[i].p });
    }
    if (!fresh.length) return;
    data.earlier = data.earlier.filter(x => x.loc !== loc || !fresh.some(f => f.start === x.start)).concat(fresh).slice(-120);
    R.store.set('earlier', data.earlier);
  }

  function rainChance(value, calibrated = false) {
    if (!Number.isFinite(value) || value < 0 || value > 100) return '–';
    const pct = Math.round(value);
    return `<span class="pbar"><i style="width:${pct}%"></i></span><b>${pct}%${calibrated ? '†' : ''}</b>`;
  }

  // Keep the comparison columns together, before any provider-specific forecast.
  function hourColumns(past, dry = false, google = false) {
    const chance = '<col class="prob-col">', amount = '<col class="mm-col">';
    const temp = '<col class="temp-col">' + (past ? '<col class="feel-col">' : '');
    return '<colgroup class="hour-cols"><col class="time-col"><col class="icon-col">' +
      (dry ? temp + amount + chance : chance + amount + temp) +
      (past ? '<col>' : (google ? '<col class="google-col">' : '') + '<col class="wind-col"><col>') + '</colgroup>';
  }

  // Keep elapsed hours separate so they never enter the remaining day's totals.
  function earlierHours(w, models, open, dry) {
    if (!w.today || !w.from) return '';
    const g = data.gauge, loc = R.locKey(R.state.loc), midnight = R.localToUTC(w.date, 0);
    let observed = false, estimated = false, site = false, ims = false;
    let body = '';
    for (let h = 0; h < w.from; h++) {
      const start = R.localToUTC(w.date, h)?.getTime();
      const timely = f => Number.isFinite(f?.at) && f.at < start && start - f.at <= 3 * 36e5;
      const saved = data.earlier?.find(x => x.loc === loc && x.start === start && timely(x));
      const prior = saved || data.ims?.earlier?.[R.hourKey(w.date, h)];
      const valid = timely(prior) && R.localToUTC(w.date, h + 1)?.getTime() - start === 36e5;
      const rain = g?.ser?.get(w.date, h), temp = g?.tser?.get(w.date, h), feel = g?.fser?.get(w.date, h);
      const actual = [rain, temp, feel].some(Number.isFinite);
      const reading = (v, model, fmt) => {
        if (Number.isFinite(v)) return fmt(v);
        const value = R.median(models.map(r => r[model]?.get(w.date, h)));
        if (value == null) return '–';
        estimated = true;
        return `<span class="muted">≈${fmt(value)}</span>`;
      };
      observed ||= actual;
      const paired = (v, key) => valid && Number.isFinite(v) && Number.isFinite(prior[key]) ? prior[key] : null;
      const p = paired(rain, 'chance'), mm = paired(rain, 'rain'), t = paired(temp, 'temp'), f = paired(feel, 'feel');
      const compare = [mm, t, f].some(Number.isFinite) || (p != null && p >= 0 && p <= 100);
      const span = compare ? ' rowspan="2"' : '';
      // An observation has no probability. The icon describes the gauge and the percent is the saved forecast.
      const icon = rain == null ? '' : rain < 0.05 ? '<small>יבש</small>' : R.wxIcon({ p: 100, mm: rain });
      const chance = `<td class="saved-chance"${span}>${rainChance(p)}</td>`;
      const values = (amount, temperature, feels, level) => {
        const amountCell = `<td class="amount"><b class="c-${R.iClass(level)}">${amount}</b></td>`;
        const tempCell = `<td class="tmp"><bdi dir="ltr">${temperature}</bdi></td>` +
          `<td class="feels"><bdi dir="ltr">${feels}</bdi></td>`;
        return dry ? tempCell + amountCell : amountCell + tempCell;
      };
      body += `<tr><th${span}>${R.hh(h)}</th><td class="wxc"${span}>${icon}</td>${dry ? '' : chance}` +
        values(reading(rain, 'ser', R.fmtMM), reading(temp, 'tser', R.fmtT), reading(feel, 'aser', R.fmtT), rain) +
        `${dry ? chance : ''}<td class="origin">${actual ? 'מדידה' : 'הערכה'}</td></tr>`;
      if (!compare) continue;
      if (saved) site = true; else ims = true;
      const time = (prior.at < midnight ? 'אתמול ' : '') + priorClock.format(prior.at);
      body += `<tr class="prior">${values(R.fmtMM(mm), R.fmtT(t), R.fmtT(f), mm)}` +
        `<td class="origin">${saved ? 'האתר' : 'שמ״ט'} <bdi>${time}</bdi></td></tr>`;
    }
    if (!observed && !estimated) return '';
    const note = [observed && 'תחנת ' + R.esc(g.st.he), ims && 'תחזית השמ״ט ל' + R.esc(data.ims.place.name),
      estimated && '≈ הערכת מודלים'].filter(Boolean).join(' · ');
    const comparison = site || ims ? '<p class="prior-key">הסמל לפי המדידה. הסיכוי לגשם והשורה השנייה לפי התחזית שנשמרה עד 3 שעות מראש.</p>' :
      observed ? '<p class="muted small plegend">אין תחזית שמורה להשוואה בשעות האלה.</p>' : '';
    const chanceHeading = '<th>סיכוי<br>לגשם</th>', amountHeading = '<th>גשם<br>במ״מ</th>', tempHeading = '<th>טמפ׳</th><th>מורגש</th>';
    const headings = dry ? tempHeading + amountHeading + chanceHeading : chanceHeading + amountHeading + tempHeading;
    return `<details class="earlier"${open ? ' open' : ''}><summary><span>שעות קודמות</span></summary>
      <p class="muted small plegend">${note}</p>${comparison}
      <div class="scroll" tabindex="0"><table class="ptable">${hourColumns(true, dry)}<thead><tr><th>שעה</th><th></th>${headings}<th>מקור</th></tr></thead>
      <tbody>${body}</tbody></table></div></details>`;
  }

  function historyTable(body) {
    return `<div class="scroll" tabindex="0"><table class="ptable"><thead><tr><th>שעה</th><th>טמפ׳</th><th>מורגש</th><th>גשם במ״מ</th></tr></thead>
      <tbody>${body}</tbody></table></div>`;
  }

  // Match server/ims-collect.py apparent(): both sides use humidity and wind in m/s.
  function comparisonFeel(row, date, h) {
    const t = row.tser?.get(date, h), rh = row.rh?.get(date, h), wind = row.wind?.get(date, h);
    if (t == null || rh == null || wind == null || rh < 0 || rh > 100 || wind < 0) return null;
    const e = rh / 100 * 6.105 * Math.exp(17.27 * t / (237.7 + t));
    return Math.round(10 * (t + 0.33 * e - 0.70 * wind - 4)) / 10;
  }

  function dayComparison(hours, now) {
    // Prefer the hours ahead, while retaining enough context near the end of a period.
    const active = hours.slice(7, now >= 20 ? 24 : 22);
    function change(group, key) {
      let sum = 0, weight = 0, possible = 0;
      for (const x of group) {
        const w = x.h >= now ? 3 : 1;
        possible += w;
        if (x[key] == null || x.today[key] == null) continue;
        sum += w * (x.today[key] - x[key]);
        weight += w;
      }
      if (!weight || weight < possible * 0.75) return null;
      const d = sum / weight;
      return Math.abs(d) < 1 ? 0 : Math.sign(d) * Math.round(Math.abs(d));
    }
    const air = change(active, 't'), feel = change(active, 'feel');
    if (air == null && feel == null) return 'אתמול לפי שעה';
    const useFeel = feel != null && feel !== air;
    const key = feel != null ? 'feel' : 't';
    const direction = d => d > 0 ? 'חם' : 'קר';
    const amount = d => Math.abs(d) === 1 ? 'במעלה' : `בכ־${Math.abs(d)}°`;
    const periods = [['בבוקר', 7, 12], ['בצהריים', 12, 17], ['בערב', 17, 24]]
      .map(([name, start, end]) => ({ name, end, d: change(active.filter(x => x.h >= start && x.h < end), key) }))
      .filter(p => p.d != null);
    const remaining = periods.filter(p => p.end > now);
    const relevant = remaining.length > 1 ? remaining : periods;
    const first = relevant.find(p => p.d);
    const reversal = first && relevant.find(p => first.d * p.d < 0);
    if (reversal) {
      return `${first.name} ${direction(first.d)}, ${reversal.name} ${direction(reversal.d)} מאתמול`;
    }
    const peak = relevant.find(p => Math.abs(p.d) >= 2 && relevant.every(q => q === p || !q.d));
    const part = now >= 17 ? remaining[0] : peak;
    const d = part ? part.d : change(active, key);
    const when = part ? part.name : 'היום';
    if (!d) return !part && air && useFeel ? `${direction(air)} יותר, התחושה דומה לאתמול` : `${when} דומה לאתמול`;
    return `${when} ${useFeel ? 'ירגיש ' : ''}${direction(d)} ${amount(d)} מאתמול`;
  }

  function yesterdayBlock(w, open, models) {
    const g = data.gauge;
    if (!g) return '';
    const date = R.addDays(w.date, -1);
    const hours = Array.from({ length: 24 }, (_, h) => {
      const future = h > w.from;
      const forecast = key => R.median(models.map(r => r[key]?.get(w.date, h)));
      const today = {
        t: (future ? null : g.tser?.get(w.date, h)) ?? forecast('tser'),
        feel: (future ? null : g.fser?.get(w.date, h)) ?? R.median(models.map(r => comparisonFeel(r, w.date, h))),
        rain: h < w.from ? g.ser.get(w.date, h) : forecast('ser')
      };
      return { h, t: g.tser?.get(date, h), feel: g.fser?.get(date, h), rain: g.ser.get(date, h), today };
    });
    if (!hours.some(x => x.t != null || x.feel != null || x.rain != null)) return '';

    const title = dayComparison(hours, w.from);
    const normal = d => R.localToUTC(R.addDays(d, 1), 0) - R.localToUTC(d, 0) === 24 * 36e5;
    const stats = (values, day) => {
      const complete = normal(day);
      const aggregate = (key, fn) => complete && values.every(x => x[key] != null)
        ? fn(...values.map(x => x[key])) : null;
      return [aggregate('t', Math.min), aggregate('t', Math.max), aggregate('feel', Math.min),
        aggregate('feel', Math.max), values[w.from].t, values[w.from].feel,
        aggregate('rain', (...mm) => mm.reduce((a, b) => a + b, 0))];
    };
    const prev = stats(hours, date), today = stats(hours.map(x => x.today), w.date);
    const labels = ['מינימום', 'מקסימום', 'מורגש מינ׳', 'מורגש מקס׳', R.hh(w.from), 'מורגש ' + R.hh(w.from), 'גשם במ״מ'];
    const comparison = labels.map((label, i) => {
      const rain = i === 6, fmt = rain ? R.fmtMM : R.fmtT;
      const a = prev[i], b = today[i];
      const delta = a == null || b == null ? null : rain ? Math.round((b - a) * 10) / 10 : Math.round(b) - Math.round(a);
      const diff = delta == null ? '–' : (delta > 0 ? '+' : delta < 0 ? '−' : '') + fmt(Math.abs(delta));
      return `<tr><th scope="row">${label}</th><td dir="ltr">${fmt(a)}</td><td dir="ltr">${fmt(b)}</td><td dir="ltr">${diff}</td></tr>`;
    }).join('');
    const partial = [...prev, ...today].some(v => v == null);
    const body = hours.map(x => `<tr${x.h === w.from ? ' class="same-hour"' : ''}><th>${R.hh(x.h)}</th>` +
      `<td dir="ltr">${R.fmtT(x.t)}</td><td dir="ltr">${R.fmtT(x.feel)}</td><td dir="ltr">${R.fmtMM(x.rain)}</td></tr>`).join('');
    return `<details class="yesterday"${open ? ' open' : ''}><summary>${title}</summary>
      <table class="compare"><thead><tr><th>מדד</th><th>אתמול</th><th>היום</th><th>שינוי</th></tr></thead>
      <tbody>${comparison}</tbody></table>
      <div class="muted small">היום משלב מדידות ותחזית. התחושה מחושבת לפי טמפרטורה, לחות ורוח.${partial ? ' נתונים חלקיים מסומנים במקף.' : ''}</div>
      <b>אתמול · ${R.ddmm(date)}</b> <span class="muted small">תחנת ${R.esc(g.st.he)}</span>
      ${historyTable(body)}</details>`;
  }

  function dryHours(w, stats, models, medT) {
    if (!medT.some(t => t != null) || !models.length ||
        models.some(r => r.partial || r.total >= R.settings.threshold || r.vals.some(v => v >= 0.05))) return false;
    if (w.today && (data.gauge?.now?.r60 >= NOT_DRY || data.radar?.chance?.some(p => p >= 0.15))) return false;
    // Low hourly probabilities alone are common even when every source predicts zero mm.
    const rainViewChance = 20;
    const signalsRain = (src, h) => src &&
      (src.ser.rain.get(w.date, h) >= 0.05 || src.ser.chance.get(w.date, h) >= rainViewChance);
    return stats.every(({ p }, i) => {
      const h = w.from + i;
      return p != null && p < rainViewChance && !sky(w.date, h).thunder &&
        !signalsRain(data.ims, h) && !signalsRain(data.google, h);
    });
  }

  // Speed is instantaneous at h, the gust is the maximum through h+1 (R.series).
  function hourlyWind(w) {
    const speed = R.series(data.ctx, 'wind_speed_10m', '');
    const gust = R.series(data.ctx, 'wind_gusts_10m', '');
    const fmt = v => Number.isFinite(v) && v >= 0 ? Math.round(v) : '–';
    return h => {
      const v = fmt(speed?.get(w.date, h)), g = fmt(gust?.get(w.date, h));
      return `<td class="wind" dir="ltr" aria-label="רוח ${v}, משב עד ${g} קמ״ש">${v}${v === '–' && g === '–' ? '' : ` <span class="muted">(${g})</span>`}</td>`;
    };
  }
  const windHeading = '<th class="wind" scope="col">רוח <small>קמ״ש</small><br>(משב)</th>';

  function hourlyUV(w) {
    const series = R.series(data.ctx, 'uv_index', '');
    return h => {
      const { value, level, description } = uvLevel(series?.get(w.date, h));
      const label = value == null ? 'אין נתון' : value + ' · קרינה ' + description;
      return `<td class="uv-hour uv-${level}" aria-label="UV ${label}">${value ?? '—'}</td>`;
    };
  }
  const uvHeading = '<th class="uv-hour" scope="col" title="מדד קרינה ממוצע בשעה">UV</th>';

  function temperatureTable(w, stats, medT, medA) {
    const uv = hourlyUV(w), wind = hourlyWind(w);
    const skies = stats.map((_, i) => sky(w.date, w.from + i));
    const clouds = skies.some(s => s.cloud != null);
    const feels = medA.some(t => t != null);
    const body = stats.map(({ p, calibrated }, i) => {
      const s = skies[i];
      return `<tr><th>${R.hh(w.from + i)}</th><td class="wxc">${R.wxIcon({ ...s, p, mm: 0 })}</td>
        <td dir="ltr"><b>${R.fmtT(medT[i])}</b></td>${feels ? `<td dir="ltr">${R.fmtT(medA[i])}</td>` : ''}
        ${clouds ? `<td>${s.cloud == null ? '–' : Math.round(s.cloud) + '%'}</td>` : ''}<td class="muted">${p == null ? '–' : p+'%'}${calibrated ? '†' : ''}</td>${wind(w.from + i)}${uv(w.from + i)}</tr>`;
    }).join('');
    const cols = '<colgroup class="hour-cols dry-cols"><col class="time-col"><col class="icon-col">' +
      (feels ? '<col class="degree-col"><col class="degree-col">' : '<col class="temp-col">') +
      (clouds ? '<col class="mm-col">' : '') + '<col class="prob-col"><col class="wind-col"><col></colgroup>';
    return `<div class="scroll"><table class="ptable">${cols}<thead><tr><th>שעה</th><th></th><th>טמפ׳</th>
      ${feels ? '<th>מורגש</th>' : ''}${clouds ? '<th>עננות</th>' : ''}<th class="chance">סיכוי לגשם</th>${windHeading}${uvHeading}</tr></thead><tbody>${body}</tbody></table></div>` +
      (stats.some(x => x.calibrated) ? '<p class="muted small">† סיכוי לפי המודלים, מכויל לפי מדידות באזור.</p>' : '');
  }

  function intervalEvidence(w, rows, threshold) {
    const fit = R.checks.interval(data.checks,R.state.loc,w,threshold,rows,data.ts);
    if (!fit || (fit.width === 1 && threshold === NOT_DRY)) return '';
    const text = fit.width === 1 ? 'הערכת המודלים לאחר כיול' : 'אומדן השוואתי לפי נתוני עבר';
    const note = fit.width > 1 ? ' בחישוב ההיסטורי לכל שעה תחזית נפרדת באותו טווח מראש. אחוז האנסמבל לחלון כולו מחושב בנפרד.' : '';
    return `<p class="vote-note">${text} · <b>${fit.p}%</b> ללפחות ${R.fmtMM(threshold)} מ״מ ב־${fit.width === 1 ? 'שעה' : fit.width+' שעות'}.${note}</p>`;
  }

  function hourlyEvidence(w, stats) {
    const lines = stats.map(({check:c,calibrated},i) => {
      if (!c) return '';
      const area = {north:'בצפון',center:'במרכז',south:'בדרום'}[c.zone];
      return `<li>${R.hh(w.from+i)} · ${c.votes} מ־5 צופים גשם. ${area} ירד גשם ב־${c.observed}% מ־${c.n} שעות תחנה דומות בטווח של כ־${c.lead*24} שעות${c.adjusted == null ? '' : ' · לאחר כיול המודלים <b>'+c.adjusted+'%</b>' + (calibrated ? ' (בטבלה)' : '')}.</li>`;
    }).filter(Boolean);
    if (!lines.length) return '';
    return `<details><summary>מתי הסכמת המודלים התממשה באזור?</summary>
      <p class="muted small">השוואה לפי מספר המודלים שצפו לפחות 0.1 מ״מ בשעה, בטווחים דומים. השעות נספרות בנפרד בכל תחנה. הכיול מבוסס על תקופת למידה מוקדמת יותר. כשיש מספיק ריצות אנסמבל, הסיכוי בטבלה הוא של האנסמבל.</p>
      <ul class="small">${lines.join('')}</ul></details>`;
  }

  /** The table under the sentence: for each hour the chance it isn't dry, typical and peak rain, temperature. */
  function hourTable(w, st, medT, medA) {
    const uv = hourlyUV(w), wind = hourlyWind(w);
    const anyEns = st.some(x => x.src === 'ens');
    const G = data.google;
    const gc = G ? st.map((_, i) => G.ser.chance.get(w.date, w.from + i)) : [];
    const showG = gc.some(x => x != null);
    const rows = st.map((x, i) => {
      const icon = R.wxIcon(Object.assign({ p: x.p, mm: x.typ }, sky(w.date, w.from + i)));
      const gr = showG ? (G.ser.rain.get(w.date, w.from + i)) : null;
      const amt = x.p == null ? '–' : x.p < 5 ? '<span class="muted">–</span>'
        : `<b class="c-${R.iClass(x.typ)}">${R.fmtMM(x.typ)}</b><span class="sl"> / </span><span class="c-${R.iClass(x.peak)}">${R.fmtMM(x.peak)}</span>`;
      return `<tr><th>${R.hh(w.from + i)}</th><td class="wxc">${icon}</td>` +
        `<td>${rainChance(x.p, x.calibrated)}</td>` +
        `<td class="amount">${amt}</td><td class="tmp"><span dir="ltr">${R.fmtT(medT[i])}</span><span class="sl"><span class="pp"> (</span><span dir="ltr">${R.fmtT(medA[i])}</span><span class="pp">)</span></span></td>` +
        (showG ? `<td class="gcol">${gc[i] == null ? '–' : `${Math.round(gc[i])}%${gr != null && gr >= 0.05 ? `<small class="c-${R.iClass(gr)}"> ${R.fmtMM(gr)}</small>` : ''}`}</td>` : '') +
        `${wind(w.from + i)}${uv(w.from + i)}</tr>`;
    }).join('');
    return `<div class="scroll"><table class="ptable">${hourColumns(false, false, showG)}<thead><tr><th>שעה</th><th></th><th><span class="p1">סיכוי שלא יהיה יבש</span><span class="p2">סיכוי<br>לגשם</span></th><th><span class="p1">אופייני / שיא</span><span class="p2">מ״מ</span><br><small><span class="p1">מ״מ בשעה</span><span class="p2">אופייני/<wbr>שיא</span></small></th><th>טמפ׳<br><small>(מורגש)</small></th>${showG ? '<th class="gcol">גוגל<br><small>סיכוי · מ״מ</small></th>' : ''}${windHeading}${uvHeading}</tr></thead><tbody>${rows}</tbody></table></div>` +
      `<p class="muted small plegend">${st.some(x => x.calibrated) ? '† הסיכוי הותאם לתוצאות שנמדדו באזור כשאין מספיק ריצות אנסמבל. ' : ''}${anyEns
        ? `לפי ${st.find(x => x.src === 'ens').n} ריצות אנסמבל. "אופייני" הוא החציון של הריצות שבהן יורד גשם באותה שעה, ו"שיא" הוא מה שריצה אחת מכל עשר כאלה צופה או יותר. האנסמבל האירופי והאמריקאי נותנים סכום ל-3 שעות, שמחולק שווה בין השעות.`
        : 'לפי המודלים (האנסמבלים לא זמינים): הסיכוי הראשוני הוא שיעור המודלים שצופים גשם, "שיא" הוא המודל הגשום ביותר.'}` +
      ` האייקון: הגשם לפי הסיכוי והכמות בשורה, השמיים לפי כיסוי העננים.` +
      (showG ? ` עמודת גוגל: הסיכוי והכמות של Google Weather ל${R.esc(G.place.name)}, מתעדכנים כל 3 שעות. היא לא נכללת בחישוב שלנו.` : '') + `</p>`;
  }

  function uvLevel(peak) {
    // Classify the same whole number we display. Zero is a valid forecast.
    const value = Number.isFinite(peak) && peak >= 0 ? Math.round(peak) : null;
    const [level, description] = value == null ? ['missing', '']
      : value < 3 ? ['low', 'נמוכה']
      : value < 6 ? ['moderate', 'בינונית']
      : value < 8 ? ['high', 'גבוהה']
      : value < 11 ? ['very-high', 'גבוהה מאוד'] : ['extreme', 'קיצונית'];
    return { value, level, description };
  }

  function todayLabel(date) {
    const daily = data.ctx?.daily;
    const i = daily?.time?.indexOf(date);
    const { value, level, description } = uvLevel(daily?.uv_index_max?.[i]);
    const explanation = value == null ? 'אין כרגע תחזית למדד הקרינה היום.'
      : `שיא מדד הקרינה הצפוי היום הוא ${value}. רמת הקרינה בשיא ${description}.`;
    return `<div class="signals">
      <details class="air-info">
        <summary class="muted" title="תחזית אזורית לפי מדד US AQI">איכות אוויר באזור <b class="air-value">${R.air ? '…' : '—'}</b></summary>
        <div class="small">
          <div class="air-data" aria-live="polite">${R.air ? 'טוען את התחזית האזורית…' : 'תחזית איכות האוויר האזורית אינה זמינה כרגע.'}</div>
          <div class="muted">תחזית אזורית ברזולוציה של כ־45 ק״מ. מדד נמוך יותר מציין אוויר נקי יותר.</div>
          <a href="https://open-meteo.com/en/docs/air-quality-api" target="_blank" rel="noopener">CAMS דרך Open-Meteo</a> ·
          <a href="https://air.sviva.gov.il/" target="_blank" rel="noopener">תחנות בישראל</a>
        </div>
      </details>
      <details class="uv-info">
      <summary class="muted wc-label">
        <span class="uv-peak uv-${level}">שיא <bdi>UV</bdi> צפוי היום <bdi>${value ?? '—'}</bdi></span>
      </summary><div class="small">${explanation}</div>
      </details>
    </div>`;
  }

  /** Today only: what the nearest gauge says now, and when it last rained. */
  function nowBlock(w, medT, medA) {
    const G = data.gauge, N = G && G.now;
    const t = N && N.t != null ? N.t : medT[0], f = N && N.f != null ? N.f : medA[0];
    let state = '', note = '', src;
    if (G && N) {
      if (N.r60 != null && N.r60 >= NOT_DRY) state = `נמדד גשם <small>(${R.fmtMM(N.r60)} מ״מ בשעה האחרונה)</small>`;
      else {
        state = N.r60 === 0 ? 'לא נמדד גשם בשעה האחרונה' : 'עכשיו';
        // The last hour with rain, up to two days back.
        const nh = R.nowHour();
        for (let k = 1; k <= 48; k++) {
          const hAbs = nh - k, date = R.addDays(R.todayStr(), Math.floor(hAbs / 24)), h = ((hAbs % 24) + 24) % 24;
          const v = G.ser.get(date, h);
          if (v != null && v >= NOT_DRY) {
            const day = date === R.todayStr() ? '' : R.dayLabel(date).split(' · ')[0] + ' ';
            note = `הגשם האחרון: עד ${day}${R.hh(h + 1)}`; break;
          }
          if (k === 48) note = 'לא ירד גשם ביומיים האחרונים';
        }
      }
      src = `מד הגשם ב${R.esc(G.st.he)}${G.km >= 1.5 ? ` (${Math.round(G.km)} ק״מ)` : ''}, ${N.at.slice(11, 16)}`;
    } else src = 'טמפרטורה לפי המודלים';
    const wetNow = N && N.r60 != null && N.r60 >= NOT_DRY;
    const icon = R.wxIcon(Object.assign({ p: N && N.r60 != null ? (wetNow ? 100 : 0) : null, mm: N ? N.r60 : 0 }, sky(R.todayStr(), R.nowHour())), 40);
    return `<div class="nowb">${icon}<div class="nowt" dir="ltr">${R.fmtT(t)}</div><div><b class="nows">${state || 'עכשיו'}</b>` +
      `<span class="small">מורגש <span dir="ltr">${R.fmtT(f)}</span>${note ? ' · ' + note : ''}</span><span class="muted small">${src}</span></div></div>`;
  }

  function measured(n, open) {
    if (!n) return '';
    const list = [['rh','לחות','%'],['dew','נקודת טל','°'],['wind','רוח',' קמ״ש'],['gust','משב',' קמ״ש']]
      .filter(([k]) => Number.isFinite(n[k])).map(([k,label,u]) => label + ' ' + n[k] + u);
    return list.length ? '<details class="small measured"' + (open ? ' open' : '') + '><summary>מדידות נוספות בתחנה</summary>' + list.join(' · ') + '</details>' : '';
  }

  function rainKey() {
    const names = ['יבש', 'טפטוף', 'קל', 'בינוני', 'חזק'];
    const items = R.rainSteps.map((min, i, steps) => {
      const max = steps[i + 1];
      const range = !i ? `&lt;${max}` : max == null ? `${min}+` : `${min}–${max}`;
      return `<span><i class="i${i}"></i>${names[i]} <bdi dir="ltr">${range}</bdi></span>`;
    });
    return `<div class="rain-key"><span>מ״מ לשעה</span>${items.join('')}</div>`;
  }

  // One keyboard stop per strip. A full-height hit area also lets a finger slide over short, dry bars.
  function bindRainStrip(strip) {
    const bars = [...strip.querySelectorAll('i')];
    let index = Math.max(0, bars.findIndex(b => b.classList.contains('now')));
    function select(i, show = true) {
      index = Math.max(0, Math.min(i, bars.length - 1));
      strip.setAttribute('aria-valuenow', index);
      strip.setAttribute('aria-valuetext', bars[index].dataset.tip);
      strip.classList.toggle('inspecting', show);
      strip.querySelector('.selected')?.classList.remove('selected');
      bars[index].classList.add('selected');
    }
    strip.setAttribute('aria-valuemax', bars.length - 1);
    select(index, false);
    const hide = () => strip.classList.remove('inspecting');
    function point(e) {
      // Include the empty column separating the two radar hours in the hit test.
      const { left, width } = strip.getBoundingClientRect();
      const col = (e.clientX - left) / width * strip.children.length;
      const cell = strip.children[Math.max(0, Math.min(Math.floor(col), strip.children.length - 1))];
      const bar = cell.matches('i') ? cell : (col % 1 < 0.5 ? cell.previousElementSibling : cell.nextElementSibling);
      const i = bars.indexOf(bar);
      if (i !== index || !strip.classList.contains('inspecting')) select(i);
    }
    strip.addEventListener('pointerdown', e => {
      strip.focus({ preventScroll: true });
      point(e);
    });
    strip.addEventListener('pointermove', point);
    strip.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') hide(); });
    strip.addEventListener('pointercancel', hide);
    strip.addEventListener('blur', hide);
    strip.addEventListener('focus', () => select(index));
    strip.addEventListener('keydown', e => {
      if (e.key === 'Escape') return hide();
      const keys = { ArrowRight: index + 1, ArrowUp: index + 1, ArrowLeft: index - 1, ArrowDown: index - 1, Home: 0, End: bars.length - 1 };
      if (keys[e.key] == null) return;
      e.preventDefault();
      select(keys[e.key]);
    });
  }

  function rainBar(v, tip, cls = '', opacity = null) {
    return `<i class="${R.iClass(v)} ${cls}" data-tip="${R.esc(tip)}"${opacity == null ? '' : ` style="--chance:${opacity.toFixed(2)}"`}></i>`;
  }

  function dayBars(w, md, stats, showKey, models = []) {
    const cells = Array.from({ length: 24 }, (_, h) => {
      const past = h < w.from, gx = past ? data.gauge?.ser.get(w.date, h) : null;
      const v = past ? gx ?? R.median(models.map(r => r.ser?.get(w.date, h))) : md[h - w.from];
      const chance = stats[h - w.from]?.p;
      const source = gx != null ? 'נמדדו' : past ? 'תחזית קודמת' : 'תחזית';
      const amount = v == null ? 'אין נתון' : `${source} ${+v.toFixed(2)} מ״מ`;
      const tip = `${R.hh(h)} · ${amount}` + (chance == null ? '' : ` · ${chance}% סיכוי לגשם`);
      return rainBar(v, tip, past && gx == null ? 'past' : w.today && h === w.from ? 'now' : '');
    }).join('');
    return `<div class="daystrip">
      <div class="rain-strip" role="slider" tabindex="0" aria-label="גשם לפי שעה, ${R.esc(R.dayLabel(w.date))}" dir="ltr">${cells}</div>
      <div class="ticks cp-ticks" aria-hidden="true"><b>00</b><b>06</b><b>12</b><b>18</b><b>24</b></div>
      ${showKey ? rainKey() : ''}
    </div>`;
  }

  /** Today only: the next hour from the rain radar (server/radar-collect.py), when fresh. */
  const RADAR_WET = 0.2;   // mm/h: the radar's lightest steps (0.1) are often a few drops, or noise
  const LIKELY = 0.5, MAYBE = 0.25;
  const DIRS = ['צפונה', 'לצפון-מזרח', 'מזרחה', 'לדרום-מזרח', 'דרומה', 'לדרום-מערב', 'מערבה', 'לצפון-מערב'];
  // Compare consecutive five-minute slots still ahead of the user, not the radar frame.
  function departure(rd) {
    if (!rd || !rd.time || !rd.step || !rd.chance?.length) return '';
    const age = (Date.now() - R.radar.utc(rd.time)) / 60000;
    const gap = R.radar.gap(rd, age);
    if (!gap) return '';
    const clock = minutes => {
      const { h, m } = R.radar.plus(rd.time, minutes);
      return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
    };
    const msg = gap.from == null ? 'עד ' + clock(gap.limit) + ' אין הפוגה ברורה של רבע שעה' :
      (gap.now ? 'מעכשיו' : 'מ־' + clock(gap.from)) + ' עד ' + clock(gap.to) + ' הסיכוי לגשם נמוך';
    return '<div class="departure"><strong>' + msg +
      '</strong><small>הערכת מכ״ם השירות המטאורולוגי מ־' + R.esc(rd.time.slice(11,16)) + ' · באחריות האתר בלבד</small></div>';
  }

  F.departure = departure;
  // Each column starts at its timestamp. Lead zero is the last observation.
  function radarSlot(rd, age = (Date.now() - R.radar.utc(rd.time)) / 60000) {
    const slot = Math.floor(age / rd.step);
    return slot >= 0 && slot <= rd.fc.length ? slot : -1;
  }

  function radarBlock(near, open) {
    const Rd = data.radar; if (!Rd) return null;
    const horizon = R.radar.timing(Rd).minutes;
    const wet = v => v >= RADAR_WET, st = Rd.step, now = Rd.past[Rd.past.length - 1], P = Rd.chance;
    const min = i => (i + 1) * st, pct = p => `${Math.round(p * 10) * 10}%`;
    // the first step from k whose chance is low and stays low for the next step too (a gap of 5 minutes isn't a stop)
    const lowFrom = k => { for (let i = k; i < P.length; i++) if (P[i] < MAYBE && (i + 1 >= P.length || P[i + 1] < MAYBE)) return i; return -1; };
    const when = (i, verb) => min(i) <= horizon ? `${verb} בעוד כ-${min(i)} דקות` : `עשוי ${verb.replace(/^צפוי /, '')} בעוד כ-${min(i)} דקות (הערכה גסה)`;
    let say;
    if (wet(now)) {
      const e = lowFrom(0);
      say = e < 0 ? (P.every(p => p >= LIKELY) ? 'יורד גשם, וכנראה יימשך לפחות שעה' : 'יורד גשם, וכנראה יימשך, אולי עם הפסקות')
        : e <= 1 ? 'יורד גשם, וצפוי להיפסק בדקות הקרובות' : min(e) > 45 ? 'יורד גשם, וכנראה יימשך רוב השעה הקרובה'
        : 'יורד גשם, ו' + when(e, 'צפוי להיפסק');
    } else {
      const s = P.findIndex(p => p >= LIKELY), top = Math.max(...P);
      if (s >= 0) {
        const e = lowFrom(s);
        say = (s <= 1 ? 'גשם צפוי להתחיל בדקות הקרובות' : 'גשם ' + when(s, 'צפוי להגיע')) +
          (e > 0 && min(e) <= horizon ? ` ולהימשך כ-${(e - s) * st} דקות` : '');
      } else if (top >= MAYBE) {
        const m = P.indexOf(top);
        say = min(m) > horizon ? `ייתכן גשם בשעה הקרובה (סיכוי של עד כ־${pct(top)}, התזמון משוער)` : `ייתכן גשם בשעה הקרובה (סיכוי של כ-${pct(top)}, בעוד כ-${min(m)} דקות)`;
      } else say = top >= 0.05 ? 'לא צפוי גשם בשעה הקרובה, אבל יש גשם באזור' : 'לא צפוי גשם בשעה הקרובה';
    }
    const age = Math.floor((Date.now() - R.radar.utc(Rd.time)) / 60000);
    if (age >= st) {
      const next = P.findIndex((p,i) => min(i) > age && p >= MAYBE);
      const end = R.radar.plus(Rd.time, next < 0 ? P.length * st : min(next));
      const at = String(end.h).padStart(2,'0') + ':' + String(end.m).padStart(2,'0');
      say = next < 0 ? 'הסיכוי לגשם נמוך עד ' + at : min(next) > horizon ?
        'ייתכן גשם בהמשך השעה, התזמון משוער' : 'ייתכן גשם בסביבות ' + at;
    }
    const M = Rd.motion, mv = M && M.kmh >= 5 ? `העננים נעים ${DIRS[Math.round(M.dir / 45) % 8]} בכ-${M.kmh} קמ״ש` : '';
    const past = Rd.past.slice(-7, -1);
    const clock = lead => {
      const { h, m } = R.radar.plus(Rd.time, lead);
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    };
    const slot = radarSlot(Rd, age);
    data.shownSlot = slot;
    const marker = lead => slot >= 0 && lead === slot * st ? 'now' : '';
    const observed = (v, lead) => rainBar(v, `${clock(lead)} · סריקת מכ״ם\n${R.fmtMM(v)} מ״מ לשעה`, marker(lead));
    const forecast = (v, p, lead, secondHourSource) => {
      // Preserve the radar's low-probability cutoff and its drizzle signal for nearby rain.
      // The readout distinguishes a wet scenario from the rate at the selected point.
      const shown = v == null ? null : p < 0.15 ? 0 : Math.max(v, RADAR_WET);
      let rate = v == null ? 'אין נתון' : `${+v.toFixed(2)} מ״מ לשעה`;
      if (v && (secondHourSource || Rd.spread > 1 || !shown)) rate = 'אם יירד, ' + rate;
      if (v === 0 && shown) rate = '0 מ״מ בנקודה, גשם בסביבה';
      const source = secondHourSource || 'הערכת מכ״ם לפי תנועת הגשם';
      const note = !secondHourSource && lead > horizon ? ' · תזמון משוער' : !secondHourSource && Rd.spread > 1 ? ' · עוצמה משוערת במסלולי הגשם' : '';
      const tip = `${clock(lead)} · ${source}\n${rate} · כ-${pct(p)} סיכוי לגשם${note}`;
      return rainBar(shown, tip, marker(lead), shown ? 0.3 + 0.7 * Math.min(1, p) : null);
    };
    const cells = past.map((v, i) => observed(v, (i - past.length) * st)).join('') + observed(now, 0) +
      Rd.fc.map((v, i) => forecast(v, P[i], min(i))).join('');
    const H2 = secondHour(Rd), h1 = past.length + 1 + Rd.fc.length, n = h1 + (H2 ? 1 + H2.cells.length : 0);
    const secondSource = H2?.radar ? 'הערכת מכ״ם גסה' : 'תחזית המודלים · פחות ודאית';
    const cells2 = H2 ? '<span class="hour-break" aria-hidden="true"></span>' + H2.cells.map(c =>
      forecast(c.v, c.p, c.lead, secondSource)).join('') : '';
    const at = k => `style="grid-column:${k}"`;
    const notes = radarNotes(Rd, wet(now) || Math.max(...P) >= MAYBE);
    let say2 = '';
    if (H2) {
      const top = Math.max(...H2.cells.map(c => c.p)), src = H2.radar ? 'לפי המשך תנועת הגשם, שפגעה טוב בשעה האחרונה' : 'לפי המודלים';
      say2 = (top < 0.15 ? 'בשעה שאחריה כנראה יבש' : top >= LIKELY ? 'בשעה שאחריה כנראה יירד גשם' : 'בשעה שאחריה ייתכן גשם') +
        ` <span class="muted small">(${top >= 0.15 && top < LIKELY ? `סיכוי של עד כ-${pct(top)}, ` : ''}${src})</span>.`;
      // the radar only moves the rain it sees: when the models expect much more (new rain forming) or much less, say so
      if (H2.radar && H2.models) {
        const mt = Math.max(...H2.models.map(c => c.p));
        if (Math.abs(mt - top) >= 0.4) say2 += ` <span class="muted small">המודלים צופים לשעה הזאת סיכוי של כ-${pct(mt)}${mt > top ? ', אולי לגשם שעוד לא נוצר' : ''}.</span>`;
      }
    }
    // Retain the original detailed text, including caveats and any conflict with the models.
    const detail = chart => `<details class="forecast-fold radar-detail"${open ? ' open' : ''}><summary>פירוט הגשם לטווח הקצר</summary>${chart}<div><b>מכ״ם:</b> ${say}.${mv ? ` <span class="muted small">${mv}.</span>` : ''}${say2 ? ' ' + say2 : ''}</div>
      ${departure(Rd)}
      ${notes.length ? `<ul class="rnotes small">${notes.map(x => `<li>${x}</li>`).join('')}</ul>` : ''}
      <span class="muted small">מכ״ם השירות המטאורולוגי, ${R.esc(Rd.time.slice(11))}. התחזית באחריות האתר בלבד.</span></details>`;
    const second = H2 && Math.max(...H2.cells.map(c => c.p));
    const secondWet = second >= 0.15 || H2?.models?.some(c => c.p >= 0.15);
    // Radar leads start at the scan time, not at the time the page is read.
    // A dry claim needs uninterrupted coverage and a signal-free point and vicinity.
    const remaining = Rd.fc.map((v, i) => ({ v, p: P[i], lead: min(i) })).filter(c => c.lead > age);
    const firstWet = wet(now) || remaining.some(c => c.p >= 0.15);
    const weak = remaining.some(c => c.v >= 0.05);
    const covered = age >= 0 && age <= 20 && st === 5 && Rd.fc.length === 12 && P.length === 12 &&
      (!Rd.j?.fc || (Rd.j.fc.length === 12 && Rd.j.fc.every((f, i) =>
        f?.t && R.radar.utc(f.t) === R.radar.utc(Rd.time) + min(i) * 60000))) &&
      Number.isFinite(now) && remaining.length === 12 - Math.floor(age / st) &&
      remaining.every(c => Number.isFinite(c.v) && c.v >= 0 && Number.isFinite(c.p) && c.p >= 0 && c.p <= 1);
    const dryRadar = covered && now >= 0 && now < 0.05 && !firstWet && !weak;
    const visible = firstWet || secondWet || !!near || now >= 0.05 || weak;
    const light = H2?.cells.filter(c => c.p >= 0.15);
    const kind = light?.length && light.every(c => c.v > 0 && c.v < 0.3) ? 'טפטוף' : 'גשם';
    const trace = near && near.h === R.radar.plus(Rd.time, 90).h && near.amount >= 0.05 && near.amount < NOT_DRY;
    const phase = trace && !secondWet ? 'בשעה השנייה ייתכן טפטוף חלש מתחת לסף הפס' : !H2 ? 'אין תחזית לשעה השנייה' :
      second < 0.15 && secondWet ? 'בשעה השנייה המודלים צופים גשם והמכ״ם לא' :
      'בשעה השנייה ' + (second >= LIKELY ? 'צפוי ' + kind : secondWet ? 'ייתכן ' + kind : 'כנראה יבש') +
      (H2.radar ? ' · הערכת מכ״ם גסה' : ' לפי המודלים · פחות ודאי');
    const current = past.length + 1 + slot;
    // Snap the midpoint to a real bar. Leave at least four columns on either side.
    const mid = Math.round((current + h1) / 2);
    const radarEnd = clock(Rd.fc.length * st);
    const axis = [
      slot < 0 || current > 5 ? `<span ${at(1)}>${clock(-past.length * st)}</span>` : '',
      slot >= 0 ? `<span class="now" ${at(current)}>עכשיו</span>` : '',
      slot >= 0 && h1 - current >= 8 ? `<span ${at(mid)}>${clock((mid - past.length - 1) * st)}</span>` : '',
      slot < 0 || h1 - current >= 5 ? `<span ${at(h1)}>${radarEnd}</span>` : '',
      H2 ? `<span ${at(n)}>${clock(H2.cells.at(-1).lead)}</span>` : ''
    ].join('');
    const caption = covered ? 'הערכת מכ״ם עד ' + radarEnd : age > 20 ? 'המכ״ם לא עדכני' : 'כיסוי המכ״ם חלקי';
    const timingHint = age >= horizon ? 'התזמון משוער · כדאי לבדוק שוב בקרוב' :
      horizon === 15 ? 'תזמון פחות ודאי · בפרט אחרי ' + clock(horizon) :
      horizon === 45 ? 'תנועה יציבה · התזמון משוער יותר אחרי ' + clock(horizon) :
      'תזמון הגשם לרוב מדויק יותר בדקות הקרובות';
    const chart = `<div class="radarb">
      <div class="radar-caption">${caption} <small>סריקת השמ״ט ב־${clock(0)}</small></div>
      ${covered ? '<div class="radar-hint">' + timingHint + '</div>' : ''}
      <div class="rain-strip" dir="ltr" role="slider" tabindex="0" aria-label="${caption}${H2 ? ', ובשעה השנייה ' + secondSource : ''}" style="--n:${n}">${cells}${cells2}</div>
      <div class="rax muted" dir="ltr" style="--n:${n}" aria-hidden="true">${axis}</div>
      <div class="phase">${phase}</div>
      <div class="radar-key">${rainKey()}<span class="radar-hint muted">דהוי = סיכוי נמוך יותר לגשם</span></div></div>`;
    let title = say, timing = '';
    if (age < st && wet(now)) {
      title = 'יורד גשם עכשיו';
      const stop = lowFrom(0);
      timing = stop > 1 && min(stop) <= horizon ? 'צפוי להיפסק בסביבות ' + clock(min(stop)) :
        say.replace(/^יורד גשם, ו?/, '');
    } else if (age < st && !wet(now)) {
      const onset = P.findIndex(p => p >= LIKELY);
      if (onset >= 0 && min(onset) <= horizon) {
        title = onset <= 1 ? 'גשם צפוי בדקות הקרובות' : 'גשם צפוי בעוד כ־' + min(onset) + ' דקות';
        timing = 'לפי המכ״ם · סביב ' + clock(min(onset));
      } else if (now >= 0.05) title = 'ייתכן טפטוף כעת';
    }
    // A clock-hour forecast may straddle the two radar windows. Quote its actual
    // interval instead of moving the second hour's precipitation type into the first.
    if (dryRadar) {
      title = age === 0 ? 'יבש בשעה הקרובה לפי המכ״ם' : 'יבש לפי המכ״ם עד ' + clock(60);
      const end = R.radar.utc(Rd.time) + 60 * 60000;
      if (near && R.localToUTC(near.date, near.h)?.getTime() < end) {
        timing = near.source + ' · ' + (near.drizzle ? 'ייתכן טפטוף' : 'ייתכן גשם') +
          ' ' + R.range(near.h, near.h + 1);
      }
    } else if (covered && !firstWet && weak && now < 0.05) {
      title = 'אות חלש במכ״ם';
      timing = 'מתחת לסף התצוגה';
    } else if (!covered && !firstWet && now < 0.05) {
      title = caption;
      timing = near ? near.source + ' · ' + (near.drizzle ? 'ייתכן טפטוף' : 'ייתכן גשם') +
        ' ' + R.range(near.h, near.h + 1) : '';
    }
    return { visible, title, timing, chart, detail: detail(visible ? '' : chart) };

  }

  /** The hour after the radar's first: [{lead, p, v}] every 15 minutes (75..120). From the radar's extrapolation
   *  while it has been doing well (R.radar.longOk) and the rain here is wide and steady; otherwise from the pooled
   *  ensemble members' chance for that clock hour. null when neither is at hand. */
  function secondHour(Rd) {
    const mem = members();
    let models = [75, 90, 105, 120].map(lead => {
      const { date, h } = R.radar.plus(Rd.time, lead - 8);   // the clock hour holding most of the quarter
      const vals = mem.map(s => s.get(date, h)).filter(x => x != null), w = vals.filter(x => x >= NOT_DRY);
      return vals.length < 20 ? null : { lead, p: w.length / vals.length, v: w.length ? R.median(w) : 0 };
    });
    if (!models.every(Boolean)) models = null;
    if (R.radar.longOk(Rd.j) && R.radar.timing(Rd).minutes > 15 && Rd.area >= 0.15 && (Rd.trend == null || (Rd.trend > 0.67 && Rd.trend < 1.5)) && Rd.fc2.length)
      return { radar: true, models, cells: Rd.fc2.map(c => ({ lead: c.lead, p: c.chance, v: c.v })) };
    return models ? { radar: false, cells: models } : null;
  }

  /** Caveats under the radar sentence, each only when the data shows it: what the forecast of half an hour ago said
   *  for now here, how the forecasts did over the country in the last hour, scattered showers, rain on its way
   *  growing or dying out, and the radar against the nearest gauge. `rainy`: rain now or in the coming hour. */
  function radarNotes(Rd, rainy) {
    const out = [], wet = v => v != null && v >= RADAR_WET, nowV = Rd.past[Rd.past.length - 1];
    if (Rd.hind != null && wet(Rd.hind) !== wet(nowV))
      out.push(wet(Rd.hind) ? 'לפני חצי שעה ההערכה צפתה כאן גשם עכשיו, ובפועל יבש. כדאי להתייחס גם להערכה הנוכחית בזהירות.'
        : 'לפני חצי שעה ההערכה צפתה כאן יבש עכשיו, ובפועל יורד גשם. כדאי להתייחס גם להערכה הנוכחית בזהירות.');
    const K = Rd.skill;
    if (rainy && K && K['30'] != null && (K.n30 ?? K.n) >= 6) {
      if (K['30'] < K.useful) out.push('בשעה האחרונה ההערכות לחצי שעה קדימה פגעו בארץ פחות טוב מהרגיל. כדאי לבדוק שוב בעוד רבע שעה.');
      else if (K['30'] >= K.useful + 0.15) out.push('בשעה האחרונה ההערכות לחצי שעה קדימה פגעו בארץ טוב.');
    }
    if (rainy && R.radar.timing(Rd).windWarning)
      out.push(Rd.wind.delayed ? 'המכ״ם מזהה שינוי בתנועה. גם הרוח בתחנה סמוכה השתנתה במדידות מלפני חצי שעה עד שעה.' :
        'הרוח ליד הקרקע השתנתה בתחנה קרובה. תנועת הגשם בגובה עשויה להיות שונה.');
    if (rainy && Rd.speedChange >= 10)
      out.push('מהירות תנועת הגשם באזור השתנתה. שעת ההגעה פחות ודאית.');
    if (rainy && Rd.spread >= 1.2)
      out.push('כיוון תנועת הגשם באזור השתנה לאחרונה. לכן קשה יותר להעריך מתי יגיע הגשם ובאיזו עוצמה.');
    if (rainy && Rd.area > 0 && Rd.area < 0.15)
      out.push('ממטרים מפוזרים: כל ממטר קטן, אז מעבר לרבע השעה הקרובה התזמון כאן לא מדויק.');
    if (rainy && Rd.trend != null) {
      if (Rd.trend >= 1.5) out.push('הגשם שבדרך לכאן התחזק בחצי השעה האחרונה. ההערכה לא מניחה שימשיך להתחזק, אז ייתכן יותר גשם.');
      else if (Rd.trend <= 0.67) out.push('הגשם שבדרך לכאן נחלש בחצי השעה האחרונה. ההערכה לא מניחה שימשיך להיחלש, אז ייתכן פחות גשם.');
    }
    // the radar against the nearest gauge, at the gauge: rain the radar sees for half the hour that the gauge
    // doesn't measure is likely evaporating on the way down; rain the gauge measures that the radar never sees, missed
    const G = data.gauge, h = G && G.now && G.now.r60 != null && R.radar.history(Rd.j, G.st.lat, G.st.lon);
    if (h) {
      const nw = h.slice(-12).filter(wet).length;
      if (nw >= 6 && G.now.r60 === 0)
        out.push(`בשעה האחרונה המכ״ם הראה גשם ליד מד הגשם ב${R.esc(G.st.he)}, אבל המד לא מדד כלום. ייתכן שחלק מהגשם מתאדה לפני שהוא מגיע לקרקע.`);
      else if (nw === 0 && G.now.r60 >= 1)
        out.push(`בשעה האחרונה מד הגשם ב${R.esc(G.st.he)} מדד ${R.fmtMM(G.now.r60)} מ״מ, אבל המכ״ם לא ראה שם גשם. ייתכן שהמכ״ם מפספס כאן חלק מהגשם.`);
    }
    return out;
  }

  /** Today only: the models against the gauge in the last two hours. When most models had rain there and the
   *  gauge stayed dry (or the reverse), the coming hours are less certain than the models' agreement says. */
  function realityCheck(rows) {
    const G = data.gauge; if (!G) return '';
    const nh = R.nowHour(), today = R.todayStr(), hs = [nh - 2, nh - 1].filter(h => h >= 0 && G.ser.get(today, h) != null);
    if (!hs.length) return '';
    const g = hs.reduce((a, h) => a + G.ser.get(today, h), 0);
    const mod = rows.filter(r => r.ser).map(r => hs.reduce((a, h) => a + (r.ser.get(today, h) || 0), 0));
    if (!mod.length) return '';
    const wetM = mod.filter(x => x >= 0.3).length, rng = R.range(hs[0], hs[hs.length - 1] + 1);
    const nowWet = G.now && G.now.r60 != null && G.now.r60 >= NOT_DRY;
    if (wetM >= Math.ceil(mod.length / 2) && g < NOT_DRY && !nowWet)
      return `<div class="reality">⚠ ${wetM} מתוך ${mod.length} המודלים צפו גשם ב-${rng}, ובמד הגשם ב${R.esc(G.st.he)} לא ירד. ייתכן שהם מאחרים או מגזימים, אז השעות הקרובות פחות ודאיות ממה שנראה כאן.</div>`;
    if (wetM === 0 && (g >= 0.5 || (G.now && G.now.r60 >= 0.5)))
      return `<div class="reality">⚠ במד הגשם ב${R.esc(G.st.he)} ירד גשם (${R.fmtMM(Math.max(g, (G.now && G.now.r60) || 0))} מ״מ), אבל אף מודל לא צפה גשם ב-${rng}. ייתכן שהשעות הקרובות גשומות יותר ממה שנראה כאן.</div>`;
    return '';
  }

  /** When the IMS forecast has clearly more rain than the models in some hours, say so under the sentence
   *  (it stays out of the vote; this only points at it). */
  function imsDiff(w, md) {
    const I = data.ims; if (!I) return '';
    let best = null, cur = null;
    for (let i = 0; i < md.length; i++) {
      const x = I.ser.rain.get(w.date, w.from + i);
      const more = x != null && x >= 1 && (md[i] == null || md[i] < 0.3 || x >= 3 * md[i]);
      if (more) { cur = cur || { a: i, peak: 0 }; cur.b = i; cur.peak = Math.max(cur.peak, x); }
      else if (cur) { if (!best || cur.b - cur.a > best.b - best.a) best = cur; cur = null; }
    }
    if (cur && (!best || cur.b - cur.a > best.b - best.a)) best = cur;
    if (!best || best.b - best.a < 1) return '';
    return `<p class="imsdiff">השירות המטאורולוגי צופה יותר גשם ב-${R.range(w.from + best.a, w.from + best.b + 1)} (עד ${R.fmtMM(best.peak)} מ״מ בשעה, ${R.iLabel(best.peak)}).</p>`;
  }

  const HOURLY_KEY = 'rn:hourlyOpen';
  function hourlyPref() { try { return localStorage.getItem(HOURLY_KEY) === '1'; } catch (e) { return false; } }
  // Remember the user's choice from a click on the summary (not from re-renders, which also fire "toggle").
  document.addEventListener('click', e => {
    const sm = e.target.closest('#fc-out details.hourly > summary'); if (!sm) return;
    const willOpen = !sm.parentElement.open;
    try { localStorage.setItem(HOURLY_KEY, willOpen ? '1' : '0'); } catch (err) { /* private mode: just not remembered */ }
  });

  /** One plain sentence for a window: how wet (from the median of the models), how spread out, the wettest
   *  stretch, hedged by how many models agree. `md` is the median per hour. */
  function summary(md, wet, n, w) {
    if (!n) return 'אין נתונים';
    const lvl = R.watch ? R.watch.level(wet, n) : (wet ? 4 : 0);
    const vals = md.filter(x => x != null), wetH = vals.filter(x => x >= 0.05).length;
    if (lvl === 0) return wetH ? 'יבש, לכל היותר טפטוף' : 'יבש';
    if (lvl === 1) return 'כנראה יבש';
    if (!wetH) return 'לא ודאי: רק חלק מהמודלים צופים גשם';
    const kind = R.iLabel(Math.max(...vals)), ratio = wetH / vals.length, len = w.to - w.from;
    let txt = (lvl === 2 ? 'אולי ' : lvl === 3 ? 'כנראה ' : '') + kind;
    if (len > 2) txt += ratio >= 0.75 ? ' לאורך רוב השעות' : ratio >= 0.35 ? ' לסירוגין' : ' בחלק מהשעות';
    if (len >= 5 && wetH > 1) {
      let bi = 0, bs = -1;
      for (let i = 0; i + 3 <= md.length; i++) { const t = (md[i] || 0) + (md[i + 1] || 0) + (md[i + 2] || 0); if (t > bs) { bs = t; bi = i; } }
      txt += `, הכי רטוב בשעות ${R.range(w.from + bi, w.from + bi + 3)}`;
    }
    return txt;
  }

  // Presentation only. The radar cutoffs, second-hour source and alert votes stay independent.
  function pooledPercent(runs) {
    const n = runs.reduce((sum, r) => sum + r.n, 0);
    return n ? Math.round(100 * runs.reduce((sum, r) => sum + r.n * r.p, 0) / n) : null;
  }

  function rainSignals(w, rows, stats) {
    const mem = members();
    const context = R.series(data.ctx, 'precipitation_probability', '');
    return stats.map(({ p }, i) => {
      const h = w.from + i;
      const values = rows.map(r => r.vals[i]).filter(Number.isFinite);
      const amount = R.median(values);
      const external = [data.ims, data.google].find(s => s &&
        (s.ser.rain.get(w.date, h) >= 0.05 || s.ser.chance.get(w.date, h) >= 20));
      // The hourly table starts at 0.1. Include lighter drizzle here without changing it.
      const runs = mem.map(s => s.get(w.date, h)).filter(Number.isFinite);
      const hint = runs.length >= 20 && runs.filter(x => x >= 0.05).length >= runs.length * 0.15;
      const modelRain = values.filter(v => v >= 0.05);
      const source = modelRain.length ? 'לפי התחזיות הראשיות' : p >= 15 || hint ? 'לפי האנסמבל' :
        external ? (external === data.ims ? 'לפי השמ״מ' : 'לפי גוגל') :
        context?.get(w.date, h) >= 20 || sky(w.date, h).thunder ? 'לפי התחזית השעתית' : '';
      const rates = modelRain.length ? modelRain : p >= 15 || hint ? runs.filter(v => v >= 0.05) :
        [external?.ser.rain.get(w.date, h)];
      const drizzle = rates.length > 0 && rates.every(v => v >= 0.05 && v < 0.3);
      return { date: w.date, h, amount, source, drizzle, possible: !!source, likely: amount >= 0.05 || p >= 50 };
    });
  }

  function rainHeadline(signals, sent, pct, wet, avail) {
    const first = signals.find(s => s.likely) || signals.find(s => s.possible);
    const split = pct != null && avail.length && ((pct >= 50 && 2 * wet < avail.length) ||
      (pct < 50 && 2 * wet > avail.length));
    if (split) return 'ייתכן גשם · התחזיות חלוקות';
    if (first?.likely && !wet) return first.amount >= 0.05 && first.amount < 0.3 ? 'צפוי טפטוף' : 'ייתכן גשם';
    if (wet) return sent;
    if (pct >= 50) return 'ייתכן גשם';
    if (first || pct >= 15) return 'כנראה יבש · ייתכן גשם';
    if (!avail.length || avail.some(r => r.partial)) return 'אין תחזית מלאה';
    return avail.some(r => r.total > 0) ? 'ייתכנו טיפות בודדות' : 'לא צפוי גשם';
  }

  // Keep the first and last spells in view, including a return after the radar window.
  function outlook(signals, from) {
    const remaining = signals.filter(s => s.h >= from);
    const slots = remaining.filter(s => s.possible);
    const strong = slots.every(s => s.likely);
    if (!slots.length) return '';
    const periods = [];
    for (const s of slots) {
      const prev = periods.at(-1);
      if (prev && prev.to === s.h) prev.to++;
      else periods.push({ from: s.h, to: s.h + 1 });
    }
    const first = periods[0], last = periods.at(-1);
    const light = slots.every(s => s.amount > 0 && s.amount < 0.3);
    const what = light ? 'טפטוף' : 'גשם';
    const start = from ? 'בהמשך' : 'במהלך היום';
    const when = periods.length === 1 ? R.range(first.from, first.to)
      : R.range(first.from, first.to) + (periods.length > 2 ? ' · לסירוגין עד ' + R.hh(last.to) : ' ושוב ' + R.range(last.from, last.to));
    return `<div class="outlook">${start} · ${strong ? 'צפוי' : 'ייתכן'} ${what} ${when}</div>`;
  }

  function dryFocus(w, rows, temps, feels) {
    // Keep this rolling window separate from the daily forecast and rain totals.
    const start = R.localToUTC(w.date, w.from).getTime();
    const hours = Array.from({length: 12}, (_, i) => R.localHour(start + i * 36e5));
    const readings = (today, key) => hours.map(({date, h}) => date === w.date
      ? today[h - w.from] : R.median(rows.map(r => r[key]?.get(date, h))));
    const gust = R.series(data.ctx, 'wind_gusts_10m', '');
    const series = [
      ['temp', 'טמפרטורה', readings(temps, 'tser')],
      ['feel', 'מורגש', readings(feels, 'aser')],
      ['wind', 'משבי רוח', hours.map(({date, h}) => gust?.get(date, h))]
    ].filter(([, , values]) => values.some(Number.isFinite));
    if (!series.length) return null;
    const max = a => Math.max(...a.filter(Number.isFinite));
    // The headline still refers only to today.
    const g = max(R.windowVals(gust, w.date, w.from, w.to)), f = max(feels);
    const wind = g >= 40 && g / 40 >= f / 32;
    const headline = wind ? 'צפויים משבים חזקים' : f >= 32 ? 'צפוי להיות חם' : '';
    const preferred = wind ? 'wind' : f >= 32 ? 'feel' : 'temp';
    const selected = series.find(([key]) => key === data.metric)?.[0] ||
      series.find(([key]) => key === preferred)?.[0] || series[0][0];
    const buttons = series.map(([key, label]) =>
      `<button type="button" data-metric="${key}" aria-pressed="${key === selected}">${label}</button>`).join('');
    const panels = series.map(([key, label, values]) => {
      const peak = max(values), low = Math.min(...values.filter(Number.isFinite));
      const idx = values.indexOf(peak);
      const fmt = key === 'wind' ? Math.round : R.fmtT;
      const name = key === 'wind' ? 'משבי רוח בקמ״ש' : key === 'feel' ? 'טמפרטורה מורגשת' : label;
      const columns = hours.map(({date, h}, i) => {
        const v = values[i], valid = Number.isFinite(v);
        const height = valid ? 8 + 24 * (v - low) / Math.max(1, peak - low) : 0;
        return `<span${i && h === 0 ? ' class="midnight"' : ''} title="${R.ddmm(date)} · ${R.hh(h)}">${valid ? fmt(v) : '–'}<i style="height:${height}px"></i><small>${R.hh(h).slice(0,2)}</small></span>`;
      }).join('');
      const when = (hours[idx].date === w.date ? '' : 'מחר ') + 'ב־' + R.hh(hours[idx].h);
      return `<div data-series="${key}"${key === selected ? '' : ' hidden'}><b>${name} · שיא <bdi>${fmt(peak)}</bdi> ${when}</b>
        <div class="focus-bars" dir="ltr">${columns}</div></div>`;
    }).join('');
    return { headline, chart: `<div class="day-focus"><div class="focus-options">${buttons}</div>
      <small>12 השעות הקרובות</small>${panels}</div>` };
  }

  function renderResults(forceAir = false) {
    const out = R.$('#fc-out');
    R.$('#fc-updated').textContent = data ? 'עודכן ' + data.at : '';
    R.$('#fc-refresh').title = data ? 'רענון (עודכן ' + data.at + ')' : 'רענון';
    if (!data) return;
    if (data.radar && Date.now() - R.radar.utc(data.radar.time) > 30 * 60000) data.radar = null;
    renderDays();
    const ms = R.activeModels();
    // Keep the hourly sections the user opened open across re-renders.
    // Hourly detail: collapsed by default; an explicit choice is remembered. A card already on screen keeps its own state.
    const cardKey = w => w.date + '_' + w.from + '_' + w.to;
    const shown = new Map(Array.from(out.querySelectorAll('.wcard[data-k]')).map(c => [c.dataset.k, !!c.querySelector('details.hourly[open]')]));
    const radarOpen = !!out.querySelector('.radar-detail[open]');
    const stationOpen = !!out.querySelector('.station-detail[open]');
    const yesterdayOpen = !!out.querySelector('.yesterday[open]');
    const measuredOpen = !!out.querySelector('.measured[open]');
    const earlier = out.querySelector('.earlier[open]')?.closest('.wcard').dataset.k;
    const why = new Set(Array.from(out.querySelectorAll('.wcard[data-k] details.why[open]')).map(d => d.closest('.wcard').dataset.k));
    const isOpen = w => shown.has(cardKey(w)) ? shown.get(cardKey(w)) : hourlyPref();
    const list = shownWindows();
    const tcharts = [];
    const skill = R.store.get('skill:' + R.locKey(R.state.loc), null);
    const thr = R.settings.threshold;
    out.innerHTML = list.map((w, wi) => {
      const compact = mode === 'days' && wi === 1;
      const rows = ms.map(m => {
        const j = data.models[m.id];
        const ser = j && !j._error ? R.series(j, 'precipitation', m.id) : null;
        const vals = R.windowVals(ser, w.date, w.from, w.to);
        const s = R.sumVals(vals, false);
        const tser = j && !j._error ? R.series(j, 'temperature_2m', m.id) : null;
        const aser = j && !j._error ? R.series(j, 'apparent_temperature', m.id) : null;
        const rh = w.today && R.series(j, 'relative_humidity_2m', m.id);
        const wind = w.today && R.series(j, 'wind_speed_10m', m.id);
        return { m, ser, tser, aser, rh, wind, vals, ...s, err: j && j._error,
          tvals: R.windowVals(tser, w.date, w.from, w.to), avals: R.windowVals(aser, w.date, w.from, w.to) };
      });
      // Typical temperature per hour = median of the models, so one outlier model doesn't skew it.
      const medT = rows[0].tvals.map((_, i) => R.median(rows.map(r => r.tvals[i])));
      const medA = rows[0].avals.map((_, i) => R.median(rows.map(r => r.avals[i])));
      const rng = a => { const v = a.filter(x => x != null); return v.length ? [Math.min(...v), Math.max(...v)] : null; };
      // Preserve the model-only arrays for saved forecasts and model comparisons.
      const measuredNow = w.today ? data.gauge?.now : null;
      const temps = medT.slice(), feels = medA.slice();
      if (measuredNow?.t != null) temps[0] = measuredNow.t;
      if (measuredNow?.f != null) feels[0] = measuredNow.f;
      const tR = rng(temps), aR = rng(feels);
      const span = r => Math.round(r[0]) === Math.round(r[1]) ? R.fmtT(r[0]) : `${Math.round(r[0])}°–${R.fmtT(r[1])}`;
      const avail = rows.filter(r => r.total != null);
      const wet = avail.filter(r => r.total >= thr).length;
      const hours = w.to - w.from;
      const base = trendBase(w, rows, data.ts);
      const moved = r => { const b = base && base.t[r.m.id]; if (b == null || r.total == null || Math.abs(r.total - b) < 0.3) return '';
        return `<div class="mtrend ${r.total > b ? 'up' : 'down'}" title="לפני ${agoText(data.ts - base.at)}: ${R.fmtMM(b)} מ״מ">${r.total > b ? '▲' : '▼'} מ-${R.fmtMM(b)}</div>`; };
      const anyMoved = rows.some(r => moved(r));
      if (R.watch && !w.today) R.watch.seen(w, R.state.loc, wet, avail.length);
      // Median of the models for each hour: what the summary sentence and the short card describe.
      const md = rows[0].vals.map((_, i) => R.median(avail.map(r => r.vals[i])));
      const label = mode === 'days' ? `${R.dayLabel(w.date)} · כל היום` : `${R.dayLabel(w.date)} · ${R.range(w.from, w.to)}`;
      const original = summary(md, wet, avail.length, w);
      const dots = `<span class="dots" aria-hidden="true">${rows.map(r => `<i class="${r.total == null ? 'na' : r.total >= thr ? 'y' : 'n'}" title="${R.esc(r.m.he)}"></i>`).join('')}</span>`;
      const medTot = avail.length ? R.median(avail.map(r => r.total)) : null;
      const votes = avail.length ? `<b>${wet}</b> מתוך ${avail.length} תחזיות ראשיות הגיעו לסף${avail.some(r => r.partial) ? " (נתונים חלקיים)" : ""}` : "אין תחזיות ראשיות זמינות";
      const stats = hourStats(w, rows);
      rememberForecast(w, medT, medA, md, stats);
      const signals = mode === 'days' ? rainSignals(w, rows, stats) : [];
      const dayPct = mode === 'days' ? dayStats(dayIdx + wi).p : null;
      const sent = mode === 'days' ? rainHeadline(signals, original, dayPct, wet, avail) : original;
      if (compact) {
        return `
      <article class="card wcard compact" data-k="${cardKey(w)}">
        <div class="cp-open" data-next="${dayIdx + 1}" role="button" tabindex="0" aria-label="הצגת ${R.esc(R.dayLabel(w.date))} במלואו">
          <div class="cp-head"><span class="muted">${label}</span><span class="muted" aria-hidden="true">‹</span></div>
          <div class="cp-sum">${sent}</div>
          <div class="agree">${dots}<span>${votes}${medTot != null && medTot >= 0.05 ? ` · כ-${R.fmtMM(medTot)} מ״מ` : ''}</span></div>
        </div>
        ${md.some(v => v >= 0.05) ? dayBars(w, md, stats, dayIdx !== 0) : ''}
      </article>`;
      }
      // History from the statistics tab (if computed for this place), for the same lead as this window:
      // a window 3 days away uses how the models did 3 days ahead. Older saved results lack per-lead data.
      const lead = Math.min(7, Math.max(0, R.daysBetween(R.todayStr(), w.date)));
      const sk = skill && skill.v === 2 ? skill.byLead[lead] : null;
      // One or two starred models (older saved results hold a single id).
      const best = (sk && sk.best ? [].concat(sk.best) : []).filter(id => rows.some(r => r.m.id === id));
      let calib = '';
      if (sk && sk.calib && sk.nModels === avail.length && avail.length === ms.length) {
        const c = sk.calib[wet];
        if (c && c[1] >= 4) calib = ` · בעבר, כש-${wet} מתוך ${avail.length} צפו גשם, ירד גשם ב-<b>${R.pct(c[0], c[1])}</b> מהמקרים (${c[1]} ימים)`;
      }
      const starNote = best.length === 1
        ? `<p class="muted small starnote">★ המודל ה${R.esc(R.modelById(best[0]).he)} צדק כאן יותר מהאחרים בימים שבהם המודלים חלקו, בתחזיות שפורסמו ${R.esc(R.leadLabel(lead))}.</p>`
        : best.length === 2
        ? `<p class="muted small starnote">★ המודלים ה${R.esc(R.modelById(best[0]).he)} וה${R.esc(R.modelById(best[1]).he)} צדקו כאן יותר מהאחרים בימים שבהם המודלים חלקו, בתחזיות שפורסמו ${R.esc(R.leadLabel(lead))}. ביניהם אין מנצח ברור.</p>`
        : '';

      const ens = R.ENSEMBLES.map(e => ({ e, r: ensembleProb(data.ens[e.id], e.id, w) })).filter(x => x.r);
      // IMS forecast for the nearest IMS town: shown for comparison, not counted in the vote or the ranking.
      let imsLine = '';
      if (data.ims) {
        const I = data.ims, iv = R.windowVals(I.ser.rain, w.date, w.from, w.to), it = R.sumVals(iv, true);
        const tv = R.windowVals(I.ser.temp, w.date, w.from, w.to).filter(x => x != null);
        const cv = R.windowVals(I.ser.chance, w.date, w.from, w.to).filter(x => x != null);
        const peak = Math.max(...iv.filter(x => x != null));
        const where = `${R.esc(I.place.name)}${I.km >= 1.5 ? ` (${Math.round(I.km)} ק״מ)` : ''}`;
        imsLine = `<div class="imsrow"><span class="imsname">השירות המטאורולוגי</span><span class="muted small">תחזית ל${where}</span>` + (it.total == null
          ? `<span class="muted">${it.n ? 'רק חלק מהשעות בטווח התחזית שלו' : 'מחוץ לטווח התחזית שלו (עד כשבוע, מהשעה הקרובה)'}</span>`
          : `<span><b class="${it.total >= thr ? 'wetc' : ''}">${R.fmtMM(it.total)}</b> מ״מ</span>` +
            (t => t ? `<span>${t}</span>` : '')(R.spreadText(iv)) +
            (peak >= 0.05 ? `<span class="pill ${R.iClass(peak)}"><small>שיא: </small>${R.iLabel(peak)}</span>` : '') +
            (cv.length ? `<span>הסתברות גשם עד <b>${Math.round(Math.max(...cv))}%</b></span>` : '') +
            (tv.length ? `<span>טמפ׳ <b dir="ltr">${Math.round(Math.min(...tv))}°–${Math.round(Math.max(...tv))}°</b></span>` : '')) +
          `<span class="muted small imsnote">לא נכלל בספירה. הדיוק שלו מוצג בלשונית ״דיוק״ (נאסף מדצמבר 2026). מקור: השירות המטאורולוגי</span></div>`;
      }
      let googleLine = '';
      if (data.google) {
        const Gg = data.google, gv2 = R.windowVals(Gg.ser.rain, w.date, w.from, w.to), gt2 = R.sumVals(gv2, true);
        const cv = R.windowVals(Gg.ser.chance, w.date, w.from, w.to).filter(x => x != null);
        const peak = Math.max(...gv2.filter(x => x != null));
        googleLine = `<div class="imsrow"><span class="imsname">Google Weather</span><span class="muted small">תחזית ל${R.esc(Gg.place.name)}${Gg.km >= 1.5 ? ` (${Math.round(Gg.km)} ק״מ)` : ''}, ${R.esc(Gg.issued.slice(11, 16))} UTC</span>` + (gt2.total == null
          ? `<span class="muted">${gt2.n ? 'רק חלק מהשעות בטווח התחזית שלו' : 'מחוץ לטווח התחזית שנאסף (48 שעות)'}</span>`
          : `<span><b class="${gt2.total >= thr ? 'wetc' : ''}">${R.fmtMM(gt2.total)}</b> מ״מ</span>` +
            (t => t ? `<span>${t}</span>` : '')(R.spreadText(gv2)) +
            (peak >= 0.05 ? `<span class="pill ${R.iClass(peak)}"><small>שיא: </small>${R.iLabel(peak)}</span>` : '') +
            (cv.length ? `<span>הסתברות גשם עד <b>${Math.round(Math.max(...cv))}%</b></span>` : '')) +
          `<span class="muted small imsnote">לא נכלל בספירה. גוגל לא מפרסמת על איזה מודל התחזית מבוססת. מקור: Google Weather</span></div>`;
      }
      // IMS warnings for this place whose validity overlaps the window. A red flood warning says more than
      // five grid models that smooth showers out, so it goes above the model cards.
      const wFrom = `${w.date} ${String(w.from).padStart(2, '0')}:00`;
      const wTo = w.to >= 24 ? `${R.addDays(w.date, 1)} ${String(w.to - 24).padStart(2, '0')}:00` : `${w.date} ${String(w.to).padStart(2, '0')}:00`;
      const wl = (data.warns || []).filter(x => x.from < wTo && x.to > wFrom);
      const when = x => { const f = x.from.slice(0, 10), t = x.to.slice(0, 10);
        return `<span dir="ltr" class="nw">${R.ddmm(f)} ${x.from.slice(11, 13)}:00–${t === f ? '' : R.ddmm(t) + ' '}${x.to.slice(11, 13)}:00</span>`; };
      const COLOR_HE = { red: 'אדומה', orange: 'כתומה', yellow: 'צהובה' };
      // Rain, floods, thunder, hail and snow get the full box. Everything else (wind, waves, heat, dust...) is one
      // quiet line, unless it is red (sea warnings stay quiet even then: they are about the sea, not the place).
      // Warnings written for aviation say nothing about a walk outside, so they go.
      const RAINY = /גשם|גשמים|שיטפ|רעמ|ברד|שלג|סער/, SEA = /ים גבוה|גלים|רחצה|לספינות/;
      const wl2 = wl.filter(x => !/לתעופה|לטיסות|תעופתי/.test(x.he));
      const big = wl2.filter(x => !SEA.test(x.type) && (x.color === 'red' || RAINY.test(x.type + ' ' + x.he)));
      const small = wl2.filter(x => !big.includes(x));
      const warnBox = wl2.length ? `<div class="warns">${big.map(x => `<details class="warn w-${x.color}"><summary>` +
          `<b>⚠ אזהרה ${COLOR_HE[x.color]}: ${R.esc(x.type)}</b>${(m => m ? ` · צפויים <b dir="ltr">${m[1]}–${m[2]}</b> מ״מ` : '')(x.he.match(/כמות הגשם הצפויה\s*(\d+)\s*עד\s*(\d+)/))} <span class="small">${when(x)}</span></summary>` +
          `<p class="small">${R.esc(x.he)}</p></details>`).join('')}` +
        small.map(x => `<details class="warn-lite"><summary><span class="wdot w-${x.color}"></span>אזהרה ${COLOR_HE[x.color]} של השירות המטאורולוגי: ${R.esc(x.type)} <span class="small">${when(x)}</span></summary>` +
          `<p class="small">${R.esc(x.he)}</p></details>`).join('') +
        (big.length ? `<p class="muted small">מקור: השירות המטאורולוגי, לפי אזור האזהרה של היישוב הקרוב. לחיצה פותחת את הנוסח המלא.</p>` : '') + `</div>` : '';
      // What the nearest IMS gauge measured in the hours of the window that have passed, so a forecast that
      // underestimates the rain shows up at once. Only when at least one hour of the window has data.
      const G = data.gauge, gv = G ? R.windowVals(G.ser, w.date, w.from, w.to) : [];
      const showG = gv.some(x => x != null);
      let gaugeLine = '';
      if (showG) {
        const gt = R.sumVals(gv), gpeak = Math.max(...gv.filter(x => x != null));
        const lastH = w.from + gv.map(x => x != null).lastIndexOf(true) + 1;  // end of the last measured hour
        gaugeLine = `<div class="imsrow"><span class="imsname">נמדד בפועל</span><span class="muted small">מד הגשם ב${R.esc(G.st.he)} (${Math.round(G.km)} ק״מ)</span>` +
          `<span><b class="${gt.total >= thr ? 'wetc' : ''}">${R.fmtMM(gt.total)}</b> מ״מ${gt.partial ? ` עד ${R.hh(lastH)}` : ''}</span>` +
          (t => t ? `<span>${t}</span>` : '')(R.spreadText(gv.slice(0, lastH - w.from))) +
          (gpeak >= 0.05 ? `<span class="pill ${R.iClass(gpeak)}" title="השעה הגשומה ביותר: ${R.fmtMM(gpeak)} מ״מ"><small>שיא: </small>${R.iLabel(gpeak)}</span>` : '') +
          `<span class="muted small imsnote">סכום לשעה מלאה, מתעדכן כל 20 דקות. מקור: השירות המטאורולוגי</span></div>`;
      }
      let ctxLine = '', ctxGust = null;
      if (data.ctx) {
        const tv = R.windowVals(R.series(data.ctx, 'temperature_2m', ''), w.date, w.from, w.to).filter(x => x != null);
        const gv = R.windowVals(R.series(data.ctx, 'wind_gusts_10m', ''), w.date, w.from, w.to).filter(x => x != null);
        const parts = [];
        if (tR) parts.push(`טמפ׳ <b dir="ltr">${span(tR)}</b>`);
        else if (tv.length) parts.push(`טמפ׳ <b dir="ltr">${span([Math.min(...tv), Math.max(...tv)])}</b>`);
        if (aR) parts.push(`מורגש <b dir="ltr">${span(aR)}</b>`);
        if (gv.length) ctxGust = Math.round(Math.max(...gv));
        if (gv.length) parts.push(`משבי רוח עד <b>${Math.round(Math.max(...gv))}</b> קמ״ש`);
        ctxLine = parts.map(p => `<span>${p}</span>`).join('');
      }

      const cards = rows.map(r => `
        <div class="mcard ${r.total != null && r.total >= thr ? 'wet' : ''}">
          <div class="mname">${best.includes(r.m.id) ? '<span class="star" title="הכי מדויק כאן בימי מחלוקת, לפי לשונית דיוק">★</span>' : ''}<span class="mpre">מודל </span>${R.esc(r.m.he)}</div>
          <div class="mcode">${R.esc(r.m.code)}</div>
          <div class="mval">${r.total == null ? '–' : R.fmtMM(r.total)}${r.partial && r.total != null ? '<sup title="חלק מהשעות מחוץ לטווח המודל">*</sup>' : ''}</div>
          ${moved(r)}
          ${r.total == null ? '' : (t => t ? `<div class="mspread" title="בכמה מהשעות יורד גשם, וכמה מ״מ בממוצע בשעה שיורד בה">${t}</div>` : '')(R.spreadText(r.vals, true))}
          ${(() => {
            // The pill describes intensity: the rainiest single hour in the window, not the total above it.
            if (r.err) return '<div class="pill na">שגיאה</div>';
            if (r.total == null) return '<div class="pill na">מחוץ לטווח</div>';
            const peak = Math.max(...r.vals.filter(x => x != null));
            return `<div class="pill ${R.iClass(peak)}" title="השעה הגשומה ביותר בחלון: ${R.fmtMM(peak)} מ״מ">${peak < 0.05 ? '' : '<small>שיא: </small>'}${R.iLabel(peak)}</div>`;
          })()}
        </div>`).join('');

      const extC = hView === 'rain' ? [data.ims ? { c: R.IMS_COL, ser: data.ims.ser.rain } : null, data.google ? { c: R.GOOGLE_COL, ser: data.google.ser.rain } : null].filter(Boolean) : [];
      const hoursHead = extC.map(x => `<th class="imsx">${R.modelHead(x.c)}</th>`).join('') + ms.map(m => `<th>${R.modelHead(m)}</th>`).join('') + (hView === 'rain' ? (showG ? `<th class="imsc" title="מד הגשם ב${R.esc(G.st.he)}"><span class="mh"><b>נמדד</b><small>${R.esc(G.st.he)}</small></span></th>` : '') : '<th><span class="mh"><b>חציון</b><small>המודלים</small></span></th>');
      let body = '';
      const tKey = hView === 'temp' ? 'tvals' : 'avals', tMed = hView === 'temp' ? medT : medA;
      for (let h = w.from; h < w.to; h++) {
        const i = h - w.from;
        body += hView === 'rain'
          ? `<tr><th>${R.hh(h)}</th>${extC.map(e => (x => `<td class="${R.iClass(x)} imsx">${R.iCell(x)}</td>`)(e.ser.get(w.date, h))).join('')}${rows.map(r => { const x = r.vals[i]; return `<td class="${R.iClass(x)}">${R.iCell(x)}</td>`; }).join('')}${showG ? (x => `<td class="${R.iClass(x)} imsc truthc">${R.iCell(x)}</td>`)(gv[i]) : ''}</tr>`
          : `<tr><th>${R.hh(h)}</th>${rows.map(r => `<td>${R.fmtT(r[tKey][i])}</td>`).join('')}<td><b>${R.fmtT(tMed[i])}</b></td></tr>`;
      }
      if (hView === 'rain') body += `<tr class="tot"><th>סה״כ</th>${extC.map(e => `<td class="imsx">${R.fmtMM(R.sumVals(R.windowVals(e.ser, w.date, w.from, w.to), true).total)}</td>`).join('')}${rows.map(r => `<td>${R.fmtMM(r.total)}</td>`).join('')}${showG ? (t => `<td class="imsc">${R.fmtMM(t.total)}${t.partial ? '<sup title="רק השעות שכבר נמדדו">*</sup>' : ''}</td>`)(R.sumVals(gv)) : ''}</tr>`;
      const seg = `<div class="seg" role="group" aria-label="מה להציג">${Object.entries(HVIEWS).map(([k, t]) =>
        `<button type="button" data-hview="${k}" class="${k === hView ? 'on' : ''}" aria-pressed="${k === hView}">${t}</button>`).join('')}</div>`;
      if (hView !== 'rain' && hours > 1) tcharts.push({ wi, x: Array.from({ length: hours }, (_, i) => R.hh(w.from + i)),
        series: rows.map(r => ({ name: r.m.code, color: r.m.color, values: r[tKey] })) });
      const tNote = hView === 'feel' ? '<p class="muted small">״מורגש״ משקלל טמפרטורה, לחות, רוח ושמש: כמה חם או קר זה מרגיש בחוץ.</p>' : '';

      // Full-day strip so the user can see whether shifting the activity helps.
      const strip = rows.map(r => `<div class="srow"><span>${R.esc(r.m.code)}</span><div class="scells">${
        Array.from({ length: 24 }, (_, h) => { const x = r.ser ? r.ser.get(w.date, h) : null; const inW = h >= w.from && h < w.to;
          return `<i class="${R.iClass(x)}${inW ? ' inw' : ''}" title="${R.hh(h)} · ${R.fmtMM(x)} מ״מ"></i>`; }).join('')}</div></div>`).join('');

      // Since the last visit: the median total of the models, when it moved by half a millimetre or more.
      let since = '';
      if (base && medTot != null) {
        const bt = R.median(avail.map(r => base.t[r.m.id]).filter(x => x != null));
        if (bt != null && Math.abs(medTot - bt) >= 0.5) since = ` · <span class="mtrend ${medTot > bt ? 'up' : 'down'}">${medTot > bt ? '▲ יותר' : '▼ פחות'} גשם מלפני ${agoText(data.ts - base.at)} (${R.fmtMM(bt)} מ״מ)</span>`;
      }
      const dry = dryHours(w, stats, avail, temps) && !signals.some(s => s.possible);
      const minute = Number(R.nowTime().split(':')[1]);
      // The two-hour horizon can overlap three clock hours, including tomorrow at night.
      const horizon = minute > 0 ? 3 : 2;
      let near = signals.slice(0, horizon).find(s => s.possible);
      if (w.today && !near && signals.length < horizon) {
        const next = { date: R.addDays(w.date, 1), from: 0, to: horizon - signals.length };
        const nextRows = rows.map(r => ({ vals: R.windowVals(r.ser, next.date, 0, next.to) }));
        near = rainSignals(next, nextRows, hourStats(next, nextRows)).find(s => s.possible);
      }
      const radar = w.today && radarBlock(near, radarOpen);
      const showRadar = !!radar?.visible;
      const showRain = mode === 'days' && !showRadar && md.some(v => v >= 0.05);
      const dayStrip = w.today || showRain ? dayBars(w, md, stats, !showRadar, avail) : '';
      const focus = w.today && !big.length && !showRadar && !signals.some(s => s.possible) && dry ? dryFocus(w, rows, temps, feels) : null;
      let later = '';
      if (mode === 'days') {
        const from = showRadar ? w.from + 2 : w.today ? w.from : 0;
        later = outlook(signals, from);
        if (!later && !big.length && showRadar && from < w.to && avail.length && !avail.some(r => r.partial)) {
          later = '<div class="outlook">בהמשך היום לא צפוי גשם נוסף</div>';
        }
      }
      let headline = sent;
      if (showRadar) headline = radar.title;
      else if (big.length && !signals.some(s => s.likely)) headline = 'אזהרת השירות המטאורולוגי';
      else if (focus?.headline && sent === 'לא צפוי גשם') headline = focus.headline + ' · ללא גשם';
      else if (w.today && showRain && !near) {
        const first = signals.find(s => s.possible);
        if (first?.h >= 18) headline = first.likely ? 'גשם צפוי רק בערב' : 'ייתכן גשם בערב';
      }
      const timing = showRadar && radar.timing ? `<div class="timing">${radar.timing}</div>` : '';
      const pct = pooledPercent(ens.map(x => x.r));
      const currentT = temps[0], currentA = feels[0];
      const current = w.today && currentT != null ? `<div class="current-line"><b>עכשיו ${R.fmtT(currentT)}</b>
        ${currentA == null ? '' : 'מורגש ' + R.fmtT(currentA)}<small>${measuredNow?.t != null ? 'בתחנה הקרובה' : 'לפי המודלים'}</small></div>` : '';
      const tLine = [w.today ? 'עד חצות' : '', tR ? `<b dir="ltr">${span(tR)}</b>` : '', ctxGust != null ? `משבים עד <b>${ctxGust}</b> קמ״ש` : ''].filter(Boolean).join('<span class="sep">·</span>');
      // Hour by hour, one square per model, then the median and the temperature.
      const gExt = [data.ims ? { c: R.IMS_COL, ser: data.ims.ser.rain } : null, data.google ? { c: R.GOOGLE_COL, ser: data.google.ser.rain } : null].filter(Boolean);
      const grid = `<div class="hgrid" style="--n:${rows.length + gExt.length}">
          <div class="hr hh"><span></span>${gExt.map(x => `<span title="${R.esc(x.c.he)}">${x.c.id === 'ims' ? 'שמ״מ' : 'G'}</span>`).join('')}${rows.map(r => `<span title="${R.esc(r.m.he)}">${R.esc(r.m.code.replace(/^ECMWF.*/, 'EC').replace(/^ARPEGE.*/, 'ARP'))}</span>`).join('')}<span>חציון</span><span>טמפ׳</span></div>
          ${md.map((m, i) => `<div class="hr"><b>${R.hh(w.from + i)}</b>${gExt.map(x => (v => `<i class="${R.iClass(v)} gx" title="${R.esc(x.c.he)} · ${R.fmtMM(v)} מ״מ"></i>`)(x.ser.get(w.date, w.from + i))).join('')}${rows.map(r => { const x = r.vals[i]; return `<i class="${R.iClass(x)}" title="${R.esc(r.m.he)} · ${R.fmtMM(x)} מ״מ"></i>`; }).join('')}<span class="hmed">${m == null ? '–' : `<b>${R.fmtMM(m)}</b> <small>${m >= 0.05 ? R.iLabel(m) : ''}</small>`}</span><span class="muted">${R.fmtT(medT[i])}</span></div>`).join('')}
        </div>
        <div class="hlegend muted"><span><i class="i0"></i>יבש</span><span><i class="i1"></i>טפטוף</span><span><i class="i2"></i>גשם קל</span><span><i class="i3"></i>גשם</span><span><i class="i4"></i>חזק</span><span>מ״מ לשעה</span></div>`;
      const acts = [
        R.watch && !w.today ? (on => `<button type="button" class="btn ghost sm${on ? ' on' : ''}" data-watch="${wi}" aria-pressed="${on}">${on ? '🔔 מתריע על שינוי' : '🔕 התראה אם התחזית משתנה'}</button>`)(R.watch.has(w, R.state.loc)) : '',
        w.date <= R.addDays(R.todayStr(), 1) ? `<button type="button" class="btn ghost sm" data-btopen="${wi}">מה חזו לפני כן? ←</button>` : ''
      ].join('');

      return `
      <article class="card wcard" data-wi="${wi}" data-k="${cardKey(w)}">
        <header class="wc-head">
          <p class="muted wc-label">${w.today ? 'היום · ' + R.ddmm(w.date) + ' · מעכשיו עד חצות' : label}</p>
          <h3 class="wc-sum">${headline}</h3>
          ${timing}
          ${later}
          ${w.today && !radar ? `<div class="radar-missing small" role="status">אין נתוני מכ״ם עדכניים למיקום הזה
            <button type="button" class="btn ghost sm" data-retry-radar${data.radarPending ? ' disabled' : ''}>${data.radarPending ? 'טוען…' : 'ניסיון חוזר'}</button></div>` : ''}
          ${big.length ? warnBox : ''}
          ${showRadar ? radar.chart : focus?.chart || ''}
          ${current}
          ${w.today ? todayLabel(w.date) : ''}
          ${imsDiff(w, md)}
          ${w.today ? realityCheck(rows) : ''}
        </header>
        ${big.length ? '' : warnBox}
        ${tLine ? `<div class="tline">${tLine}</div>` : ''}
        ${showRain ? dayStrip : ''}
        ${radar?.detail || ''}
        ${mode === 'custom' ? bestSlot(w, wi, rows, wet, avail, thr) : ''}
        <details class="hourly"${isOpen(w) ? ' open' : ''}><summary><span>לפי שעה</span><span class="muted small">${dry ? (aR ? 'טמפרטורה ומורגש' : 'טמפרטורה') : 'סיכוי, כמות וטמפרטורה'}</span></summary>
          ${!showRain ? dayStrip : ''}
          ${earlierHours(w, rows, earlier === cardKey(w), dry)}
          ${dry ? temperatureTable(w, stats, temps, feels) : hourTable(w, stats, temps, feels)}
        </details>
        ${w.today ? `<details class="forecast-fold station-detail"${stationOpen ? ' open' : ''}><summary>מדידות בתחנה והשוואה לאתמול</summary>
          ${nowBlock(w, medT, medA)}${measured(data.gauge?.now, measuredOpen)}${yesterdayBlock(w, yesterdayOpen, rows)}</details>` : ''}
        <details class="why"${why.has(cardKey(w)) ? ' open' : ''}><summary>למה? · השוואת תחזיות</summary>
          <div class="vote-note">לפחות ${R.fmtMM(thr)} מ״מ במצטבר בשעות שנבחרו · ${pct == null ? 'אין נתוני אנסמבל' : `<b>${pct}%</b> מריצות האנסמבל`}</div>
        <div class="agree">${dots}<span>${votes}${medTot != null && medTot >= 0.05 ? ` · כ-${R.fmtMM(medTot)} מ״מ` : ''}${calib}${since}</span></div>
          ${wet && headline !== original ? `<p class="vote-note">לפי התחזיות הראשיות · ${original}</p>` : ''}
          ${!wet && avail.length && !avail.some(r => r.partial) ? `<p class="vote-note">${avail.some(r => r.total > 0) ? 'לפחות אחת מהתחזיות הראשיות צופה משקעים מתחת לסף.' : 'כל התחזיות הראשיות מציגות אפס משקעים.'}</p>` : ''}
          ${intervalEvidence(w,rows,thr)}
          ${hourlyEvidence(w, stats)}
          ${imsLine}${googleLine}
          <div class="htitle"><b>כל מודל לפי שעה</b><span class="muted small">כל משבצת = מודל אחד${gExt.length ? `. ${gExt.map(x => x.c.id === 'ims' ? 'השמ״מ' : 'גוגל (G)').join(' ו')} ראשונים, ולא נכללים בחציון` : ''}</span></div>
          ${grid}
          <div class="mgrid" style="--n:${rows.length <= 5 ? rows.length : Math.ceil(rows.length / 2)}">${cards}</div>
          ${anyMoved ? `<p class="muted small starnote">▲▼ לעומת התחזית שראיתם כאן לפני ${agoText(data.ts - base.at)}.</p>` : ''}
          ${starNote}
          ${gaugeLine}
          ${ensBlock(ens)}
          ${aR ? `<div class="ctx"><span>טמפ׳ מורגשת <b dir="ltr">${span(aR)}</b></span></div>` : ''}
          <div class="hview htitle"><b>כל המספרים</b>${seg}<span class="muted small">${hView === 'rain' ? 'מ״מ לשעה' : 'מעלות צלזיוס'}</span></div>
          ${hView !== 'rain' && hours > 1 ? `<div class="hview">${R.legend(ms.map(m => ({ name: m.code, color: m.color })))}</div><div class="chartbox tchart" data-wi="${wi}" style="margin:0 12px 6px"></div>` : ''}
          <div class="scroll"><table class="htable"><thead><tr><th>שעה</th>${hoursHead}</tr></thead><tbody>${body}</tbody></table></div>
          ${hView === 'rain' && mode === 'custom' ? `<div class="strip"><p class="strip-t">כל היום (החלון שלכם מסומן)</p><div class="srow"><span></span><div class="ticks"><b>00</b><b>06</b><b>12</b><b>18</b><b>24</b></div></div>${strip}</div>` : hView === 'rain' ? '' : `<div class="hview">${tNote}</div>`}
        </details>
        ${acts ? `<div class="ctx wacts">${acts}</div>` : ''}
      </article>`;
    }).join('');
    R.air?.mount(forceAir);
    // Keep the last elapsed hour next to the forecast even when the history scrolls.
    out.querySelectorAll('.earlier').forEach(details => {
      const hourly = details.closest('.hourly');
      const showLatest = () => {
        if (!hourly.open || !details.open) return;
        const scroll = details.querySelector('.scroll');
        scroll.scrollTop = scroll.scrollHeight;
      };
      details.addEventListener('toggle', showLatest);
      hourly.addEventListener('toggle', showLatest);
    });
    out.querySelectorAll('.rain-strip').forEach(bindRainStrip);
    tcharts.forEach(c => R.lineChart(out.querySelector(`.tchart[data-wi="${c.wi}"]`), { x: c.x, series: c.series, yAuto: true, yFmt: v => Math.round(v) + '°' }));
  }
})(window.R);
