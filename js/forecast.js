/* Tab 1: live forecast for activity windows. */
(function (R) {
  'use strict';
  const F = R.forecast = {};
  let windows = [];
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

  F.init = function (urlWindows) {
    windows = validWindows(urlWindows);
    if (!windows.length) windows = validWindows(R.store.get('windows', []));
    if (!windows.length) windows = [defaultWindow()];
    renderEditor();
    R.$('#add-win').addEventListener('click', () => {
      const lastW = windows[windows.length - 1];
      const d = lastW ? R.addDays(lastW.date, 1) : R.todayStr();
      windows.push({ date: d <= R.addDays(R.todayStr(), 15) ? d : R.todayStr(), from: lastW ? lastW.from : 16, to: lastW ? lastW.to : 21 });
      changed();
    });
    R.$('#fc-refresh').addEventListener('click', () => load(true));
    R.$('#fc-out').addEventListener('click', e => {
      const sh = e.target.closest('[data-shift]');
      if (sh) { const w = windows[+sh.dataset.shift]; if (w) { const len = w.to - w.from; w.from = +sh.dataset.f; w.to = w.from + len; changed(); R.toast('החלון הועבר ל-' + R.hh(w.from) + '–' + R.hh(w.to)); } return; }
      const wb = e.target.closest('[data-watch]');
      if (wb) { const w = windows[+wb.dataset.watch]; if (w && R.watch) R.watch.toggle(w).then(() => renderResults()); return; }
      const o = e.target.closest('[data-btopen]');
      if (o) { const w = windows[+o.dataset.btopen]; if (w) R.backtest.open(w.date, w.from, w.to); return; }
      const b = e.target.closest('[data-hview]'); if (!b) return;
      hView = b.dataset.hview; renderResults();
    });
    R.onLoc(() => { if (R.currentTab === 'forecast') load(); else loadedFor = null; });
    pruneTrend();
  };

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
  F.show = function () { if (loadedFor !== R.locKey(R.state.loc) + '|' + modelsKey()) load(); else renderResults(); };
  F.getWindows = () => windows;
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

  async function load(force) {
    const loc = R.state.loc;
    const key = R.locKey(loc) + '|' + modelsKey();
    const out = R.$('#fc-out');
    if (!force && loading && loading.key === key) return loading.p;
    out.innerHTML = R.loading('מושך תחזיות מ-' + R.activeModels().length + ' מודלים…');
    const opt = { force: !!force };
    const p = (async () => {
      const [models, ens, ctx, ims, gauge, warns] = await Promise.all([
        R.allSettled(R.activeModels().map(m => [m.id, R.fetchJSON(R.api.forecast(loc, m.fc || m.id), opt)])),
        R.allSettled(R.ENSEMBLES.map(m => [m.id, R.fetchJSON(R.api.ensemble(loc, m.id), opt)])),
        R.fetchJSON(R.api.context(loc), opt).catch(() => null),
        R.ims.forecast(loc),
        R.ims.gauge(loc),
        R.ims.warnings(loc)
      ]);
      if (R.locKey(R.state.loc) + '|' + modelsKey() !== key) return;
      data = { models, ens, ctx, ims, gauge, warns, at: R.nowTime(), ts: Date.now() };
      loadedFor = key;
      renderResults();
    })();
    loading = { key, p };
    try { await p; } catch (e) { out.innerHTML = R.errorBox('שגיאה בטעינת התחזית: ' + e.message); }
    finally { loading = null; }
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
    const probs = `<span class="ens-t">אנסמבלים <small class="muted">(${n} ריצות)</small></span><span class="muted">הסתברות לגשם:</span>` +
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
    return `<div class="ens">${probs}${amt}<span class="muted small imsnote">כל מרכז חיזוי מריץ את המודל עשרות פעמים, כל פעם ממצב התחלתי מעט שונה. ההסתברות היא אחוז הריצות שצופות גשם בחלון${amt ? ', ו״בדרך כלל״ הוא הטווח של 80% מהריצות' : ''}.</span></div>`;
  }

  function verdict(wet, avail) {
    if (!avail) return { cls: 'v-na', t: 'אין נתונים' };
    const r = wet / avail;
    if (r === 0) return { cls: 'v-dry', t: 'יבש' };
    if (r < 0.34) return { cls: 'v-mostly-dry', t: 'כנראה יבש' };
    if (r < 0.67) return { cls: 'v-unsure', t: 'לא ודאי' };
    if (r < 1) return { cls: 'v-mostly-wet', t: 'כנראה תירטבו' };
    return { cls: 'v-wet', t: 'תירטבו' };
  }

  const HOURLY_KEY = 'rn:hourlyOpen';
  function hourlyPref() { try { return localStorage.getItem(HOURLY_KEY) !== '0'; } catch (e) { return true; } }
  // Remember the user's choice from a click on the summary (not from re-renders, which also fire "toggle").
  document.addEventListener('click', e => {
    const sm = e.target.closest('#fc-out details.hourly > summary'); if (!sm) return;
    const willOpen = !sm.parentElement.open;
    try { localStorage.setItem(HOURLY_KEY, willOpen ? '1' : '0'); } catch (err) { /* private mode: just not remembered */ }
  });

  function renderResults() {
    const out = R.$('#fc-out');
    R.$('#fc-updated').textContent = data ? 'עודכן ' + data.at : '';
    if (!data) return;
    const ms = R.activeModels();
    // Keep the hourly sections the user opened open across re-renders.
    // Hourly detail: open by default; closing it is remembered. A card already on screen keeps its own state.
    const shown = new Map(Array.from(out.querySelectorAll('.wcard')).map(c => [+c.dataset.wi, !!c.querySelector('details.hourly[open]')]));
    const isOpen = wi => shown.has(wi) ? shown.get(wi) : hourlyPref();
    const tcharts = [];
    const skill = R.store.get('skill:' + R.locKey(R.state.loc), null);
    const thr = R.settings.threshold;
    out.innerHTML = windows.map((w, wi) => {
      const rows = ms.map(m => {
        const j = data.models[m.id];
        const ser = j && !j._error ? R.series(j, 'precipitation', m.id) : null;
        const vals = R.windowVals(ser, w.date, w.from, w.to);
        const s = R.sumVals(vals, false);
        const tser = j && !j._error ? R.series(j, 'temperature_2m', m.id) : null;
        const aser = j && !j._error ? R.series(j, 'apparent_temperature', m.id) : null;
        return { m, ser, vals, ...s, err: j && j._error,
          tvals: R.windowVals(tser, w.date, w.from, w.to), avals: R.windowVals(aser, w.date, w.from, w.to) };
      });
      // Typical temperature per hour = median of the models, so one outlier model doesn't skew it.
      const medT = rows[0].tvals.map((_, i) => R.median(rows.map(r => r.tvals[i])));
      const medA = rows[0].avals.map((_, i) => R.median(rows.map(r => r.avals[i])));
      const rng = a => { const v = a.filter(x => x != null); return v.length ? [Math.min(...v), Math.max(...v)] : null; };
      const tR = rng(medT), aR = rng(medA);
      const span = r => Math.round(r[0]) === Math.round(r[1]) ? R.fmtT(r[0]) : `${Math.round(r[0])}°–${R.fmtT(r[1])}`;
      const avail = rows.filter(r => r.total != null);
      const wet = avail.filter(r => r.total >= thr).length;
      const v = verdict(wet, avail.length);
      const hours = w.to - w.from;
      const base = trendBase(w, rows, data.ts);
      const moved = r => { const b = base && base.t[r.m.id]; if (b == null || r.total == null || Math.abs(r.total - b) < 0.3) return '';
        return `<div class="mtrend ${r.total > b ? 'up' : 'down'}" title="לפני ${agoText(data.ts - base.at)}: ${R.fmtMM(b)} מ״מ">${r.total > b ? '▲' : '▼'} מ-${R.fmtMM(b)}</div>`; };
      const anyMoved = rows.some(r => moved(r));
      if (R.watch) R.watch.seen(w, R.state.loc, wet, avail.length);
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
          `<span class="muted small imsnote">לא נכלל בספירה. הדיוק שלו מוצג בלשונית ״מי מדויק?״ (נאסף מדצמבר 2026). מקור: השירות המטאורולוגי</span></div>`;
      }
      // IMS warnings for this place whose validity overlaps the window. A red flood warning says more than
      // five grid models that smooth showers out, so it goes above the model cards.
      const wFrom = `${w.date} ${String(w.from).padStart(2, '0')}:00`;
      const wTo = w.to >= 24 ? `${R.addDays(w.date, 1)} ${String(w.to - 24).padStart(2, '0')}:00` : `${w.date} ${String(w.to).padStart(2, '0')}:00`;
      const wl = (data.warns || []).filter(x => x.from < wTo && x.to > wFrom);
      const when = x => { const f = x.from.slice(0, 10), t = x.to.slice(0, 10);
        return `<span dir="ltr" class="nw">${R.ddmm(f)} ${x.from.slice(11, 13)}:00–${t === f ? '' : R.ddmm(t) + ' '}${x.to.slice(11, 13)}:00</span>`; };
      const COLOR_HE = { red: 'אדומה', orange: 'כתומה', yellow: 'צהובה' };
      const warnBox = wl.length ? `<div class="warns">${wl.map(x => `<details class="warn w-${x.color}"><summary>` +
          `<b>⚠ אזהרה ${COLOR_HE[x.color]}: ${R.esc(x.type)}</b>${(m => m ? ` · צפויים <b dir="ltr">${m[1]}–${m[2]}</b> מ״מ` : '')(x.he.match(/כמות הגשם הצפויה\s*(\d+)\s*עד\s*(\d+)/))} <span class="small">${when(x)}</span></summary>` +
          `<p class="small">${R.esc(x.he)}</p></details>`).join('')}` +
        `<p class="muted small">מקור: השירות המטאורולוגי, לפי אזור האזהרה של היישוב הקרוב. לחיצה פותחת את הנוסח המלא.</p></div>` : '';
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
      let ctxLine = '';
      if (data.ctx) {
        const tv = R.windowVals(R.series(data.ctx, 'temperature_2m', ''), w.date, w.from, w.to).filter(x => x != null);
        const gv = R.windowVals(R.series(data.ctx, 'wind_gusts_10m', ''), w.date, w.from, w.to).filter(x => x != null);
        const parts = [];
        if (tR) parts.push(`טמפ׳ <b dir="ltr">${span(tR)}</b>`);
        else if (tv.length) parts.push(`טמפ׳ <b dir="ltr">${span([Math.min(...tv), Math.max(...tv)])}</b>`);
        if (aR) parts.push(`מורגש <b dir="ltr">${span(aR)}</b>`);
        if (gv.length) parts.push(`משבי רוח עד <b>${Math.round(Math.max(...gv))}</b> קמ״ש`);
        ctxLine = parts.map(p => `<span>${p}</span>`).join('');
      }

      const cards = rows.map(r => `
        <div class="mcard ${r.total != null && r.total >= thr ? 'wet' : ''}">
          <div class="mname">${best.includes(r.m.id) ? '<span class="star" title="הכי מדויק כאן בימי מחלוקת, לפי לשונית מי מדויק?">★</span>' : ''}<span class="mpre">מודל </span>${R.esc(r.m.he)}</div>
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

      const hoursHead = ms.map(m => `<th>${R.modelHead(m)}</th>`).join('') + (hView === 'rain' ? (data.ims ? '<th class="imsc"><span class="mh"><b>שמ״מ</b><small>IMS</small></span></th>' : '') + (showG ? `<th class="imsc" title="מד הגשם ב${R.esc(G.st.he)}"><span class="mh"><b>נמדד</b><small>${R.esc(G.st.he)}</small></span></th>` : '') : '<th><span class="mh"><b>חציון</b><small>המודלים</small></span></th>');
      let body = '';
      const tKey = hView === 'temp' ? 'tvals' : 'avals', tMed = hView === 'temp' ? medT : medA;
      for (let h = w.from; h < w.to; h++) {
        const i = h - w.from;
        body += hView === 'rain'
          ? `<tr><th>${R.hh(h)}</th>${rows.map(r => { const x = r.vals[i]; return `<td class="${R.iClass(x)}">${R.iCell(x)}</td>`; }).join('')}${data.ims ? (x => `<td class="${R.iClass(x)} imsc">${R.iCell(x)}</td>`)(data.ims.ser.rain.get(w.date, h)) : ''}${showG ? (x => `<td class="${R.iClass(x)} imsc truthc">${R.iCell(x)}</td>`)(gv[i]) : ''}</tr>`
          : `<tr><th>${R.hh(h)}</th>${rows.map(r => `<td>${R.fmtT(r[tKey][i])}</td>`).join('')}<td><b>${R.fmtT(tMed[i])}</b></td></tr>`;
      }
      if (hView === 'rain') body += `<tr class="tot"><th>סה״כ</th>${rows.map(r => `<td>${R.fmtMM(r.total)}</td>`).join('')}${data.ims ? `<td class="imsc">${R.fmtMM(R.sumVals(R.windowVals(data.ims.ser.rain, w.date, w.from, w.to), true).total)}</td>` : ''}${showG ? (t => `<td class="imsc">${R.fmtMM(t.total)}${t.partial ? '<sup title="רק השעות שכבר נמדדו">*</sup>' : ''}</td>`)(R.sumVals(gv)) : ''}</tr>`;
      const seg = `<div class="seg" role="group" aria-label="מה להציג">${Object.entries(HVIEWS).map(([k, t]) =>
        `<button type="button" data-hview="${k}" class="${k === hView ? 'on' : ''}" aria-pressed="${k === hView}">${t}</button>`).join('')}</div>`;
      if (hView !== 'rain' && hours > 1) tcharts.push({ wi, x: Array.from({ length: hours }, (_, i) => R.hh(w.from + i)),
        series: rows.map(r => ({ name: r.m.code, color: r.m.color, values: r[tKey] })) });
      const tNote = hView === 'feel' ? '<p class="muted small">״מורגש״ משקלל טמפרטורה, לחות, רוח ושמש: כמה חם או קר זה מרגיש בחוץ.</p>' : '';

      // Full-day strip so the user can see whether shifting the activity helps.
      const strip = rows.map(r => `<div class="srow"><span>${R.esc(r.m.code)}</span><div class="scells">${
        Array.from({ length: 24 }, (_, h) => { const x = r.ser ? r.ser.get(w.date, h) : null; const inW = h >= w.from && h < w.to;
          return `<i class="${R.iClass(x)}${inW ? ' inw' : ''}" title="${R.hh(h)} · ${R.fmtMM(x)} מ״מ"></i>`; }).join('')}</div></div>`).join('');

      return `
      <article class="card wcard" data-wi="${wi}">
        <header class="wc-head">
          <div><h3>${R.esc(R.dayLabel(w.date))} · ${R.range(w.from, w.to)}</h3>
          <p class="muted">${hours} שעות · סה״כ גשם לחלון במ״מ${hours > 1 ? ', בכמה מהשעות יורד, וכמה בממוצע בשעה שיורד בה' : ''}</p></div>
          <div class="verdict ${v.cls}">${v.t}</div>
        </header>
        <div class="agree">
          <div class="dots">${rows.map(r => `<i class="${r.total == null ? 'na' : r.total >= thr ? 'y' : 'n'}" title="${R.esc(r.m.he)}"></i>`).join('')}</div>
          <span><b>${wet}</b> מתוך ${avail.length} מודלים צופים גשם (≥${thr} מ״מ)${calib}</span>
        </div>
        ${warnBox}
        <div class="mgrid" style="--n:${rows.length <= 5 ? rows.length : Math.ceil(rows.length / 2)}">${cards}</div>
        ${anyMoved ? `<p class="muted small starnote">▲▼ לעומת התחזית שראיתם כאן לפני ${agoText(data.ts - base.at)}.</p>` : ''}
        ${starNote}
        ${bestSlot(w, wi, rows, wet, avail, thr)}
        ${imsLine}${gaugeLine}
        ${ensBlock(ens)}
        ${ctxLine ? `<div class="ctx">${ctxLine}</div>` : ''}
        <div class="ctx wacts">${R.watch ? (on => `<button type="button" class="btn ghost sm${on ? ' on' : ''}" data-watch="${wi}" aria-pressed="${on}">${on ? '🔔 מתריע על שינוי' : '🔕 התראה אם התחזית משתנה'}</button>`)(R.watch.has(w, R.state.loc)) : ''}${w.date <= R.addDays(R.todayStr(), 1) ? `<button type="button" class="btn ghost sm" data-btopen="${wi}">מה חזו לחלון הזה לפני כן? ←</button>` : ''}</div>
        <details class="hourly"${isOpen(wi) ? ' open' : ''}><summary>פירוט שעתי: גשם וטמפרטורה</summary>
          <div class="hview">${seg}<span class="muted small">${hView === 'rain' ? 'מ״מ לשעה' : 'מעלות צלזיוס'}</span></div>
          ${hView !== 'rain' && hours > 1 ? `<div class="hview">${R.legend(ms.map(m => ({ name: m.code, color: m.color })))}</div><div class="chartbox tchart" data-wi="${wi}" style="margin:0 12px 6px"></div>` : ''}
          <div class="scroll"><table class="htable"><thead><tr><th>שעה</th>${hoursHead}</tr></thead><tbody>${body}</tbody></table></div>
          ${hView === 'rain' ? `<div class="strip"><p class="strip-t">כל היום (החלון שלכם מסומן)</p><div class="srow"><span></span><div class="ticks"><b>00</b><b>06</b><b>12</b><b>18</b><b>24</b></div></div>${strip}</div>` : `<div class="hview">${tNote}</div>`}
        </details>
      </article>`;
    }).join('');
    tcharts.forEach(c => R.lineChart(out.querySelector(`.tchart[data-wi="${c.wi}"]`), { x: c.x, series: c.series, yAuto: true, yFmt: v => Math.round(v) + '°' }));
  }
})(window.R);
