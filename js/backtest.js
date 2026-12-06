/* Tab 2: hindcast — what did each model predict, 0..7 days ahead, for a window (past, today or tomorrow). */
(function (R) {
  'use strict';
  const B = R.backtest = {};
  const MAX_LEAD = 7;
  const VARS = ['precipitation', 'temperature_2m', 'apparent_temperature'];
  let last = null;
  let runId = 0;  // a newer check makes an older one that is still loading drop its result
  // Same-day rows: single past runs from N hours before the window starts (Open-Meteo keeps runs from about early 2026).
  const SUB_HOURS = [18, 12, 6];
  /* ECMWF: the forecast tab uses the 9 km HRES (`fc`), whose past runs are kept from about October 2025;
   * for dates since then the hindcast uses it too, so both tabs show the same model. */
  const HRES_FROM = '2025-11-01';
  const srcId = (m, date) => m.fc && date >= HRES_FROM ? m.fc : m.id;
  const GLOBAL_RUN = { gfs_seamless: 'gfs_global', icon_seamless: 'icon_global', gem_seamless: 'gem_global', meteofrance_seamless: 'meteofrance_arpege_world' };
  /** Table rows, oldest first: 7..1 days before, then 18/12/6 hours before the window, then the same-day run.
   *  For a window that has not ended, the same-day row is the latest forecast, and rows with no run yet are left out. */
  const leadRows = () => [
    ...Array.from({ length: MAX_LEAD }, (_, i) => MAX_LEAD - i).map(L => ({ k: 'd' + L, label: R.leadLabel(L), opt: last.pending, get: m => last.fc[m.id][L] })),
    ...SUB_HOURS.map(H => ({ k: 'h' + H, label: H + ' שעות לפני', sub: true, opt: true, get: m => (last.fcH[m.id] || {})[H] || EMPTY })),
    { k: 'd0', label: last.pending ? 'התחזית העדכנית' : R.leadLabel(0), get: m => last.fc[m.id][0] }
  ].filter(r => !r.opt || last.ms.some(m => r.get(m).vals.some(v => v != null) || r.get(m).tvals.some(v => v != null)));
  const EMPTY = { vals: [], total: null, tvals: [], avals: [] };
  let tView = 'temp';    // temperature section: temp | feel
  let hView = 'rain';    // hourly detail: rain | temp | feel
  const seg = (attr, cur, opts) => `<div class="seg" role="group">${Object.entries(opts).map(([k, t]) =>
    `<button type="button" ${attr}="${k}" class="${k === cur ? 'on' : ''}" aria-pressed="${k === cur}">${t}</button>`).join('')}</div>`;

  B.init = function (p) {
    const y = R.addDays(R.todayStr(), -1);
    const d = R.$('#bt-date');
    d.max = R.addDays(R.todayStr(), 1); d.min = '2024-01-01';
    d.value = p && p.date && p.date <= d.max ? p.date : y;
    R.$('#bt-from').innerHTML = R.hourOptions(0, 23, p && p.from != null ? p.from : 8);
    R.$('#bt-to').innerHTML = R.hourOptions(1, 24, p && p.to != null ? p.to : 20);
    R.$('#bt-truth').innerHTML = R.TRUTH_SOURCES.map(t => `<option value="${t.id}">${R.esc(t.he)}</option>`).join('');
    R.$('#bt-form').addEventListener('submit', e => { e.preventDefault(); run(); });
    R.$('#bt-from').addEventListener('change', () => fixHours('from'));
    R.$('#bt-to').addEventListener('change', () => fixHours('to'));
    R.$$('[data-bt-preset]').forEach(b => b.addEventListener('click', () => {
      const [f, t] = b.dataset.btPreset.split('-').map(Number);
      R.$('#bt-from').value = f; R.$('#bt-to').value = t;
    }));
    R.$('#bt-out').addEventListener('change', e => {
      if (e.target.id === 'bt-lead' && last) renderHourly(e.target.value);
      if (e.target.id === 'bt-score') { R.settings.scoreMode = e.target.value; R.saveSettings(); if (last) render(); if (R.stats && R.stats.rerender) R.stats.rerender(); }
    });
    R.$('#bt-out').addEventListener('click', e => {
      if (!last) return;
      const t = e.target.closest('[data-tview]'), h = e.target.closest('[data-bhview]');
      const mark = (sel, v) => R.$('#bt-out').querySelectorAll(sel).forEach(b => { const on = b.getAttribute(sel.slice(1, -1)) === v; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
      if (t) { tView = t.dataset.tview; mark('[data-tview]', tView); renderTemp(); }
      if (h) { hView = h.dataset.bhview; mark('[data-bhview]', hView); renderHourly(R.$('#bt-lead').value); }
    });
    R.onLoc(() => { runId++; R.$('#bt-out').innerHTML = ''; last = null; });  // a check still loading is for the old place
  };
  function fixHours(which) {
    const f = R.$('#bt-from'), t = R.$('#bt-to');
    if (+t.value <= +f.value) { if (which === 'from') t.value = Math.min(24, +f.value + 1); else f.value = Math.max(0, +t.value - 1); }
  }
  B.params = () => ({ date: R.$('#bt-date').value, from: +R.$('#bt-from').value, to: +R.$('#bt-to').value });
  B.open = function (date, from, to) {
    R.$('#bt-date').value = date; R.$('#bt-from').value = from; R.$('#bt-to').value = to;
    R.go('backtest');
    run();
  };

  async function run() {
    const me = ++runId;
    const { date, from, to } = B.params();
    const out = R.$('#bt-out');
    if (!date) { out.innerHTML = R.errorBox('בחרו תאריך'); return; }
    if (date > R.addDays(R.todayStr(), 1)) { out.innerHTML = R.errorBox('אפשר לבדוק עד מחר. לימים רחוקים יותר עדיין אין תחזיות קודמות להשוואה'); return; }
    // The window has not ended yet: show how the forecast changed, without a verdict.
    const pending = !(R.localToUTC(date, to) <= new Date());
    R.syncURL();
    const loc = R.state.loc, ms = R.activeModels(), truthId = R.$('#bt-truth').value;
    const lastDay = to >= 24 ? R.addDays(date, 1) : date;  // rain of 23:00-24:00 is stamped 00:00 the next day
    const manualRaw = R.$('#bt-manual').value.trim();
    out.innerHTML = R.loading('מושך את התחזיות שפורסמו לפני ' + R.fullDate(date) + '…');
    R.$('#bt-date').max = R.addDays(R.todayStr(), 1);  // the page may have stayed open past midnight
    try {
      const subP = subDay(loc, ms, date, from, to);  // independent of the requests below, so it loads alongside them
      const [prev, live, truthJ, gauge, imsL, imsF, gL, gF] = await Promise.all([
        R.allSettled(ms.map(m => [m.id, R.fetchJSON(R.api.previous(loc, srcId(m, date), date, lastDay, MAX_LEAD, VARS), { ttl: 36e5 })])),
        // Window not over: the latest forecast comes from the live API, exactly as the forecast tab fetches it
        // (same URL, so the same cached answer). The Previous Runs API can still hold an older run for hours
        // that have not come yet (for ICON it repeated the day-before run).
        pending ? R.allSettled(ms.map(m => [m.id, R.fetchJSON(R.api.forecast(loc, m.fc || m.id))])) : null,
        R.fetchJSON(R.api.archive(loc, date, lastDay, R.truthModel(truthId), VARS), { ttl: 36e5 }).catch(e => ({ _error: e.message })),
        truthId === 'ims_gauge' ? R.ims.gauge(loc) : null,
        R.ims.leads(loc), pending ? R.ims.forecast(loc) : null,
        R.google.leads(loc), pending ? R.google.forecast(loc) : null
      ]);
      // forecasts[model][lead] = {vals,total,tvals,avals}
      const fc = {}, stale = new Set();
      ms.forEach(m => {
        fc[m.id] = [];
        const j = prev[m.id] && !prev[m.id]._error ? prev[m.id] : null;
        const id = srcId(m, date);
        const at = (v, L) => R.windowVals(j ? R.series(j, L ? v + '_previous_day' + L : v, id) : null, date, from, to);
        for (let L = 0; L <= MAX_LEAD; L++) {
          const vals = at('precipitation', L);
          fc[m.id][L] = { vals, total: R.sumVals(vals, true).total, tvals: at('temperature_2m', L), avals: at('apparent_temperature', L) };
        }
        // A lead whose rain is identical, hour by hour, to the next older one is the archive repeating that older
        // run (seen for ICON when Open-Meteo's Previous Runs fell two days behind). Two real runs never match like
        // that over a rainy window, so hide the repeat rather than show the model as steady.
        const x0 = a => a.map(() => null);
        const same = (a, b) => a.length && a.every((v, i) => v != null && v === b[i]) && a.some(v => v >= 0.05);
        const rep = fc[m.id].map((x, L) => L < MAX_LEAD && same(x.vals, fc[m.id][L + 1].vals));
        rep.forEach((r, L) => { if (r) { fc[m.id][L] = { vals: x0(fc[m.id][L].vals), total: null, tvals: x0(fc[m.id][L].vals), avals: x0(fc[m.id][L].vals), stale: true }; stale.add(m.he); } });
        const lj = live && live[m.id] && !live[m.id]._error ? live[m.id] : null;
        if (lj) {
          const lat = v => R.windowVals(R.series(lj, v, m.fc || m.id), date, from, to);
          const vals = lat('precipitation');
          if (vals.some(v => v != null)) fc[m.id][0] = { vals, total: R.sumVals(vals, true).total, tvals: lat('temperature_2m'), avals: lat('apparent_temperature') };
        }
      });
      // IMS and Google, from the forecasts archived on our server: rain only for past runs.
      const ext = [];
      const extCol = (col, L_, F_) => {
        if (!L_ && !F_) return;
        const nul = R.windowVals(null, date, from, to);
        const rows = Array.from({ length: MAX_LEAD + 1 }, (_, L) => {
          if (L === 0 && F_) {
            const v = R.windowVals(F_.ser.rain, date, from, to);
            return { vals: v, total: R.sumVals(v, true).total, tvals: R.windowVals(F_.ser.temp, date, from, to), avals: F_.ser.feel ? R.windowVals(F_.ser.feel, date, from, to) : nul };
          }
          const v = L_ ? R.windowVals({ get: (d, h) => L_.rain(L, d, h) }, date, from, to) : nul;
          return { vals: v, total: R.sumVals(v, true).total, tvals: nul, avals: nul };
        });
        if (!rows.some(x => x.vals.some(v => v != null))) return;
        const where = L_ || F_;
        fc[col.id] = rows;
        ext.push(Object.assign({}, col, { place: where.place, km: where.km }));
      };
      extCol(R.IMS_COL, imsL, imsF);
      extCol(R.GOOGLE_COL, gL, gF);
      const fcH = await subP;
      if (me !== runId) return;
      const tj = truthJ && !truthJ._error ? truthJ : null;
      const tvals = R.windowVals(tj ? R.series(tj, 'temperature_2m', truthId) : null, date, from, to);
      const avals = R.windowVals(tj ? R.series(tj, 'apparent_temperature', truthId) : null, date, from, to);
      let truth = { vals: R.windowVals(tj ? R.series(tj, 'precipitation', truthId) : null, date, from, to) };
      truth.total = R.sumVals(truth.vals, true).total;
      truth.src = R.TRUTH_SOURCES.find(t => t.id === truthId).he;
      truth.kind = 'obs';
      if (truthId === 'ims_gauge') {
        const gv = gauge ? R.windowVals(gauge.ser, date, from, to) : null, gt = gv ? R.sumVals(gv, true).total : null;
        if (gt != null) truth = { vals: gv, total: gt, src: `מד הגשם של השמ״מ ב${gauge.st.he} (${Math.round(gauge.km)} ק״מ). מקור הנתונים: השירות המטאורולוגי`, kind: 'obs' };
        else truth.src = `ERA5 משולב (${gauge ? 'בתחנת ' + gauge.st.he + ' אין נתונים מלאים לשעות האלה' : 'אין תחנה של השמ״מ עד 15 ק״מ, או שאין עדיין נתונים'})`;
      }
      if (pending) {  // keep the hours measured so far for the hourly table, but no total and no verdict
        const gv = gauge ? R.windowVals(gauge.ser, date, from, to) : null;
        const so = gv ? R.sumVals(gv) : null;
        truth = so && so.total != null
          ? { vals: gv, total: null, sofar: so.total, src: `מד הגשם של השמ״מ ב${gauge.st.he} (${Math.round(gauge.km)} ק״מ), בשעות שכבר עברו. מקור הנתונים: השירות המטאורולוגי`, kind: 'pending' }
          : { vals: truth.vals.map(() => null), total: null, src: '', kind: 'pending' };
      } else if (manualRaw !== '' && !isNaN(+manualRaw)) {
        truth = { vals: truth.vals.map(() => null), total: +manualRaw, src: 'הזנה ידנית', kind: 'manual' };
      } else if (truth.total == null) {
        const l0 = ms.map(m => fc[m.id][0].total).filter(v => v != null).sort((a, b) => a - b);
        if (l0.length) {
          const med = l0.length % 2 ? l0[(l0.length - 1) / 2] : (l0[l0.length / 2 - 1] + l0[l0.length / 2]) / 2;
          // Not a truth: grading the models against their own median marks nearly all of them right. Keep it
          // as a hint on the truth card only, with no verdict, no ranking and no ✓/✗.
          truth = { vals: truth.vals, total: null, proxy: med, src: truth.src, kind: 'proxy' };
        }
      }
      truth.tvals = tvals; truth.avals = avals;
      truth.tsrc = R.TRUTH_SOURCES.find(t => t.id === truthId).he; truth.tstation = false;
      if (gauge) {  // station temperature when it covers every hour, or when ERA5 has nothing yet
        const gt = R.windowVals(gauge.tser, date, from, to), ga = R.windowVals(gauge.fser, date, from, to);
        if (gt.every(v => v != null) || (!tvals.some(v => v != null) && gt.some(v => v != null))) {
          truth.tvals = gt; truth.avals = ga; truth.tstation = true;
          truth.tsrc = `תחנת השמ״מ ב${gauge.st.he}, ${Math.round(gauge.km)} ק״מ. מקור הנתונים: השירות המטאורולוגי`;
        }
      }
      const errs = ms.filter(m => prev[m.id] && prev[m.id]._error).map(m => m.he + ': ' + prev[m.id]._error);
      last = { date, from, to, ms, cols: ext.concat(ms), ext, fc, fcH, truth, errs, pending, stale: [...stale] };
      render();
    } catch (e) {
      if (me === runId) out.innerHTML = R.errorBox('שגיאה: ' + e.message);
    }
  }

  /** fcH[model][H]: the latest run at least H hours before the window starts (falls back one cycle, e.g. GEM runs 00/12 only). */
  async function subDay(loc, ms, date, from, to) {
    const out = {};
    const start = R.localToUTC(date, from), end = R.localToUTC(date, to);
    if (!start || !end || date < '2026-01-01') return out;
    const vars = VARS;
    const jobs = [];
    ms.forEach(m => SUB_HOURS.forEach(H => jobs.push((async () => {
      const id = GLOBAL_RUN[m.id] || srcId(m, date);
      const t = new Date(start.getTime() - H * 36e5);
      t.setUTCHours(Math.floor(t.getUTCHours() / 6) * 6, 0, 0, 0);
      for (let back = 0; back < 2; back++) {
        const run = new Date(t.getTime() - back * 6 * 36e5);
        if (run > new Date()) continue;  // this run has not started yet
        const hours = Math.ceil((end - run) / 36e5) + 1;
        try {
          const j = await R.fetchJSON(R.api.single(loc, id, run.toISOString().slice(0, 13) + ':00', hours, vars), { ttl: 864e5 });
          const at = v => R.windowVals(R.series(j, v, id), date, from, to);
          const vals = at('precipitation');
          (out[m.id] = out[m.id] || {})[H] = { vals, total: R.sumVals(vals, true).total, tvals: at('temperature_2m'), avals: at('apparent_temperature'),
            run: run.toISOString().slice(11, 13) + ':00 UTC, ' + R.ddmm(run.toISOString().slice(0, 10)) };
          return;
        } catch (e) { /* run not kept, or not run at this cycle: try the previous one */ }
      }
    })())));
    await Promise.all(jobs);
    return out;
  }

  function render() {
    const { date, from, to, ms, cols, ext, fc, truth, errs, pending, stale } = last;
    const thr = R.settings.threshold;
    const out = R.$('#bt-out');
    const tw = truth.total == null ? null : truth.total >= thr;
    // Timing modes need the actual rain hour by hour; a total typed in by hand can only be judged as a total.
    let mode = R.scoreMode();
    const hourlyTruth = truth.vals && truth.vals.length && truth.vals.every(v => v != null);
    const fellBack = (mode === 'blocks' || mode === 'hourly') && !hourlyTruth;
    if (fellBack) mode = 'total';
    const judge = e => tw == null || !e ? null : R.scoreFc(e, truth, mode, thr);
    const ok = e => { const j = judge(e); return j == null ? null : R.scoreMark(j.s) === 'ok'; };

    // "Locked in" lead: the earliest lead from which the model stayed correct all the way to the event.
    const summary = cols.map(m => {
      let lock = -1, noOlder = false, gap = false;
      for (let L = 0; L <= MAX_LEAD; L++) {
        if (fc[m.id][L].stale) continue;  // unknown run: neither right nor wrong
        const r = ok(fc[m.id][L]);
        if (r === true) { lock = L; continue; }
        gap = r === null;  // no forecast at this lead, as opposed to a wrong one
        // Stopped because the model's range ends here (no older runs), not because it was wrong.
        noOlder = r === null && truth.total != null && fc[m.id].slice(L).every(x => x.total == null);
        break;
      }
      const avail = fc[m.id].filter(x => x.total != null).length;
      const errs = fc[m.id].map(x => x.total == null || truth.total == null ? null : Math.abs(x.total - truth.total)).filter(x => x != null);
      const mae = errs.length ? errs.reduce((a, b) => a + b, 0) / errs.length : null;
      const sc = fc[m.id].map(x => x.stale ? null : judge(x)).filter(Boolean);
      const avgS = sc.length ? sc.reduce((a, x) => a + x.s, 0) / sc.length : null;
      // A model that was right in every run it has ranks with those right all week.
      const rank = noOlder && lock >= 0 ? MAX_LEAD : lock;
      return { m, lock, noOlder, gap, rank, avail, mae, avgS };
    }).sort((a, b) => b.rank - a.rank || b.lock - a.lock || (b.avgS ?? -1) - (a.avgS ?? -1) || (a.mae ?? 99) - (b.mae ?? 99));

    const lockTxt = s => s.avail === 0 ? 'אין נתונים לתאריך הזה' :
      s.lock < 0 ? (s.gap ? (s.m.ext ? 'אין לו תחזית מלאה מאותו יום (נשמרות רק תחזיות מיום לפני ומעלה)' : 'אין לו תחזית מלאה מאותו יום') : 'טעה גם בתחזית של אותו יום') :
      s.noOlder ? `צדק בכל הריצות שיש לו (טווח המודל מגיע רק עד ${R.leadLabel(s.lock)})` :
      s.lock === 0 ? 'צדק רק בתחזית של אותו יום' :
      `צדק כבר ${R.leadLabel(s.lock)}${s.lock === MAX_LEAD ? ' (ואולי קודם)' : ''} ולא שינה דעה`;

    const rows = [];
    const LR = leadRows();
    const firstK = LR.some(r => r.k === 'd1') ? 'd1' : 'd0';
    const showPct = mode === 'blocks' || mode === 'hourly';
    for (const r of LR) {
      const get = m => m.ext ? (r.k[0] === 'd' ? fc[m.id][+r.k.slice(1)] : EMPTY) : r.get(m);
      const ents = cols.map(get), vals = ents.map(e => e.total);
      const av = ms.map(m => r.get(m).total).filter(v => v != null);  // the vote: the models only
      const k = av.filter(v => v >= thr).length;
      rows.push(`<tr${r.sub ? ' class="subd"' : ''}><th>${R.esc(r.label)}</th>${vals.map((v, i) => {
        const j = judge(ents[i]), mk = j ? R.scoreMark(j.s) : null;
        const tip = [ents[i].run ? 'ריצת ' + ents[i].run : '', j && showPct ? `ציון ${Math.round(j.s * 100)}% (${j.n} ${mode === 'hourly' ? 'שעות' : 'בלוקים'})` : ''].filter(Boolean).join(' · ');
        return `<td class="${R.iClass(v)}${cols[i].ext ? ' imsx' : ''}"${tip ? ` title="${R.esc(tip)}"` : ''}><span class="mk ${mk || ''}">${mk ? R.MARK_SYM[mk] : ''}</span>${R.fmtMM(v)}${j && showPct ? `<small class="scp">${Math.round(j.s * 100)}%</small>` : ''}</td>`;
      }).join('')}<td class="cons">${av.length ? k + '/' + av.length : '–'}</td></tr>`);
    }
    if (truth.total != null) rows.push(`<tr class="actual"><th>בפועל</th><td colspan="${cols.length}" class="${R.iClass(truth.total)}"><b>${R.fmtMM(truth.total)} מ״מ</b> · ${tw ? 'ירד גשם' : 'נשאר יבש'}</td><td></td></tr>`);

    const scoreSel = `<label class="inline">איך לשפוט: <select id="bt-score">${Object.entries(R.SCORE_MODES).map(([k, v]) => `<option value="${k}"${k === R.scoreMode() ? ' selected' : ''}>${R.esc(v.he)}${k === 'blocks' ? ' (ברירת מחדל)' : ''}</option>`).join('')}</select></label>`;
    const extNote = ext.length ? `<p class="muted small">${ext.map(c => `${R.esc(c.he)}: התחזית ל${R.esc(c.place.name)}${c.km >= 1.5 ? ` (${Math.round(c.km)} ק״מ)` : ''}`).join(' · ')}. נשמרות אצלנו רק תחזיות הגשם שלהם, ולא שעות לפני או טמפרטורה; הם לא נספרים בעמודת ״צופים גשם״.</p>` : '';

    const series = cols.map(m => ({ name: m.code, color: m.color, values: Array.from({ length: MAX_LEAD + 1 }, (_, i) => fc[m.id][MAX_LEAD - i].total) }));
    const xl = Array.from({ length: MAX_LEAD + 1 }, (_, i) => R.leadShort(MAX_LEAD - i));

    out.innerHTML = `
      <div class="card truth ${tw == null ? '' : tw ? 'is-wet' : 'is-dry'}">
        <div><div class="muted">${R.esc(R.fullDate(date))} · ${R.range(from, to)} · ${R.esc(R.state.loc.name)}</div>
          <div class="tbig">${pending ? 'החלון עוד לא נגמר' : truth.total == null ? 'אין עדיין נתוני אמת' : tw ? 'ירד גשם' : 'נשאר יבש'}
            ${truth.total != null ? `<span>${R.fmtMM(truth.total)} מ״מ</span>` : ''}</div>
          <div class="muted small">${pending
            ? (truth.sofar != null ? `נמדד עד עכשיו: <b>${R.fmtMM(truth.sofar)} מ״מ</b> · ${R.esc(truth.src)}` : 'כאן רואים איך התחזית לחלון השתנתה עד עכשיו. מי צדק יתברר אחרי שהחלון ייגמר.')
            : `מקור: ${R.esc(truth.src || '–')}`} · סף גשם ${thr} מ״מ לחלון</div></div>
      </div>
      ${truth.total == null && !pending ? `<p class="note">${truth.kind === 'proxy'
        ? `לשעות האלה אין עדיין מדידה: אין מד גשם קרוב עם נתונים מלאים, ו-ERA5 מתעדכן בעיכוב של כ-5 ימים. בתחזיות של אותו יום, חציון המודלים היה <b>${R.fmtMM(truth.proxy)} מ״מ</b>, אבל זו לא מדידה, ולכן אין כאן סימוני ✓/✗. `
        : 'אין נתוני אמת לתאריך הזה. '}כדי לסמן מי צדק, הזינו ידנית כמה גשם ירד (שדה ״כמות שנמדדה״).</p>` : ''}
      ${stale.length ? `<p class="note">ב${R.esc(stale.join(', '))}: חלק מהתחזיות הקודמות זהות שעה-שעה לריצה ישנה יותר, כלומר הארכיון של Open-Meteo עוד לא עודכן בריצות החדשות. הן מסומנות ב-– ולא נספרות.</p>` : ''}
      ${errs.length ? `<p class="note">חלק מהמודלים לא החזירו נתונים: ${R.esc(errs.join(' · '))}</p>` : ''}

      ${tw == null ? '' : `<section class="card">
        <h3 class="ch">מי צדק, ומאיזה שלב</h3>
        <ol class="rank">${summary.map(s => `
          <li><span class="sw" style="background:${s.m.color}"></span><b>${R.esc(s.m.he)}</b> <small>${R.esc(s.m.code)}</small>
          <span class="rk-t">${R.esc(lockTxt(s))}</span>
          <span class="rk-e">${[s.avgS == null ? '' : `ציון ממוצע ${Math.round(s.avgS * 100)}%`, s.mae == null ? '' : 'סטייה בסכום ' + R.fmtMM(s.mae) + ' מ״מ'].filter(Boolean).join(' · ')}</span></li>`).join('')}</ol>
        <p class="muted small">״צדק״ = ציון של 75% ומעלה ${R.esc(R.SCORE_MODES[mode].he)}. הציון הממוצע הוא על כל הריצות שיש לו.</p>
      </section>`}

      <section class="card">
        <div class="row-between"><h3 class="ch">התחזית לחלון, לפי כמה זמן מראש פורסמה</h3>${tw == null ? '' : scoreSel}</div>
        <p class="muted small">כל שורה היא הריצה שפורסמה כך וכך ימים לפני השעה המבוקשת${LR.some(r => r.sub) ? '. שורות ״שעות לפני״: הריצה האחרונה שהתחילה לפחות כך וכך שעות לפני תחילת החלון (בדרך כלל היא מתפרסמת 3–6 שעות אחרי שהתחילה)' : ''}. המספר הוא הסכום לחלון.</p>
        ${tw == null ? '' : `<p class="muted small"><b>✓</b> צדק (75% ומעלה) · <b>≈</b> חלקית (50%–75%) · <b>✗</b> טעה. ${R.esc(R.SCORE_MODES[mode].note)}${fellBack ? ' (אין מדידה לפי שעה, כי הכמות הוזנה ידנית, ולכן נשפט לפי הסכום.)' : ''}</p>`}
        ${extNote}
        <div class="scroll"><table class="htable bt">
          <thead><tr><th>מתי פורסם</th>${cols.map(m => `<th${m.ext ? ' class="imsx"' : ''}>${R.modelHead(m)}</th>`).join('')}<th>צופים גשם</th></tr></thead>
          <tbody>${rows.join('')}</tbody></table></div>
      </section>

      <section class="card">
        <h3 class="ch">איך התחזית התפתחה עם הזמן (מ״מ לחלון)</h3>
        ${R.legend(series)}
        <div id="bt-chart" class="chartbox"></div>
        <p class="muted small">ציר הזמן: משמאל — שבוע לפני, מימין — ${pending ? 'התחזית העדכנית' : 'ביום עצמו'}.${truth.total != null ? ' הקו המקווקו הוא מה שירד בפועל.' : ''}</p>
      </section>

      <section class="card">
        <div class="row-between"><h3 class="ch">טמפרטורה: מה נחזה מול מה היה</h3>${seg('data-tview', tView, { temp: 'טמפרטורה', feel: 'מורגש' })}</div>
        <div id="bt-temp"></div>
      </section>

      <section class="card">
        <div class="row-between"><h3 class="ch">פירוט שעתי</h3>
          ${seg('data-bhview', hView, { rain: 'גשם', temp: 'טמפרטורה', feel: 'מורגש' })}
          <label class="inline">ריצה: <select id="bt-lead">${LR.map(r => `<option value="${r.k}"${r.k === firstK ? ' selected' : ''}>${R.esc(r.label)}</option>`).join('')}</select></label></div>
        <div id="bt-hourly"></div>
      </section>`;
    renderTemp();
    R.lineChart(R.$('#bt-chart'), { x: xl, series, ref: truth.total != null ? { value: truth.total, label: 'בפועל ' + R.fmtMM(truth.total) + ' מ״מ' } : null, yFmt: v => +v.toFixed(1) });
    renderHourly(firstK);
  }

  /* Hourly error of a forecast against what happened, averaged over the window's hours. */
  const tErr = (vals, actual) => R.mean(vals.map((v, i) => v == null || actual[i] == null ? null : Math.abs(v - actual[i])));
  const errCls = e => e == null ? '' : e < 1 ? 'dgood' : e < 2 ? 'dok' : 'dbad';

  function renderTemp() {
    const { ms, fc, truth } = last;
    const key = tView === 'temp' ? 'tvals' : 'avals';
    const act = truth[key] || [], has = act.some(v => v != null);
    const av = act.filter(v => v != null);
    let best = null;
    const rows = [];
    for (const r of leadRows()) {
      rows.push(`<tr${r.sub ? ' class="subd"' : ''}><th>${R.esc(r.label)}</th>${ms.map(m => {
        const f = r.get(m)[key], mean = R.mean(f), e = has ? tErr(f, act) : null;
        if (r.k === 'd1' && e != null && (!best || e < best.e)) best = { m, e };
        return `<td class="tcell">${R.fmtT(mean)}${e == null ? '' : `<small class="${errCls(e)}">סטייה ${e.toFixed(1)}°</small>`}</td>`;
      }).join('')}</tr>`);
    }
    if (has) rows.push(`<tr class="actual"><th>בפועל</th><td colspan="${ms.length}"><b>ממוצע ${R.fmtT(R.mean(av))}</b> · בין <span dir="ltr">${R.fmtT(Math.min(...av))}</span> ל-<span dir="ltr">${R.fmtT(Math.max(...av))}</span></td></tr>`);
    R.$('#bt-temp').innerHTML = `
      <p>${has ? `בפועל: <b>ממוצע ${R.fmtT(R.mean(av))}</b>, בין <span dir="ltr">${R.fmtT(Math.min(...av))}</span> ל-<span dir="ltr">${R.fmtT(Math.max(...av))}</span>
        <span class="muted small">(${R.esc(truth.tsrc)})</span>`
        : '<span class="muted">אין עדיין נתוני אמת לטמפרטורה בתאריך הזה: ERA5 מתעדכן בעיכוב של כ-5 ימים, ואין תחנה של השמ״מ עד 15 ק״מ עם נתונים לשעות האלה. מוצגות רק התחזיות.</span>'}</p>
      ${best ? `<p class="small">הכי קרוב בתחזית מיום לפני: <b>${R.esc(best.m.he)}</b> <small>${R.esc(best.m.code)}</small>, עם סטייה ממוצעת של ${best.e.toFixed(1)}° לשעה.</p>` : ''}
      <div class="scroll"><table class="htable bt">
        <thead><tr><th>מתי פורסם</th>${ms.map(m => `<th>${R.modelHead(m)}</th>`).join('')}</tr></thead>
        <tbody>${rows.join('')}</tbody></table></div>
      <p class="muted small">בכל תא: ממוצע הטמפרטורה ${tView === 'feel' ? 'המורגשת ' : ''}שנחזתה לחלון${has ? ', ומתחתיו בכמה מעלות התחזית טעתה בממוצע בכל שעה' : ''}.
        ${tView === 'feel' ? '״מורגש״ משקלל טמפרטורה, לחות ורוח.' : ''} ${truth.tstation ? '״בפועל״ נמדד בתחנה, שעשויה להיות חמה או קרה מעט מהמקום שבחרתם.' : '״בפועל״ הוא ממוצע של משבצת ברוחב קילומטרים ולא תחנת מדידה, ולכן ייתכן הבדל של מעלה או שתיים.'}</p>`;
  }

  function renderHourly(k) {
    const { from, to, ms, truth } = last;
    const lr = leadRows().find(r => r.k === k) || leadRows()[0];
    const F = m => m.ext ? (lr.k[0] === 'd' ? last.fc[m.id][+lr.k.slice(1)] : EMPTY) : lr.get(m);
    if (hView !== 'rain') {
      const key = hView === 'temp' ? 'tvals' : 'avals', act = truth[key] || [];
      const hasA = act.some(v => v != null);
      let tb = '';
      for (let h = from; h < to; h++) {
        const i = h - from;
        tb += `<tr><th>${R.hh(h)}</th>${ms.map(m => { const v = F(m)[key][i]; const d = v == null || act[i] == null ? null : Math.abs(v - act[i]);
          return `<td class="${errCls(d)}">${R.fmtT(v)}</td>`; }).join('')}${hasA ? `<td class="truthc"><b>${R.fmtT(act[i])}</b></td>` : ''}</tr>`;
      }
      R.$('#bt-hourly').innerHTML = `<div class="scroll"><table class="htable"><thead><tr><th>שעה</th>${ms.map(m => `<th>${R.modelHead(m)}</th>`).join('')}${hasA ? '<th><span class="mh"><b>בפועל</b><small>אמת</small></span></th>' : ''}</tr></thead><tbody>${tb}</tbody></table></div>
        ${hasA ? '<p class="muted small">צבע המספר: ירוק = פחות ממעלה מהאמת, כתום = עד 2 מעלות, אדום = יותר.</p>' : ''}`;
      return;
    }
    const hasT = truth.vals.some(v => v != null);
    const cs = last.cols;
    let body = '';
    for (let h = from; h < to; h++) {
      const i = h - from;
      body += `<tr><th>${R.hh(h)}</th>${cs.map(m => { const v = (F(m).vals || [])[i]; return `<td class="${R.iClass(v)}${m.ext ? ' imsx' : ''}">${R.iCell(v)}</td>`; }).join('')}${hasT ? `<td class="${R.iClass(truth.vals[i])} truthc">${R.iCell(truth.vals[i])}</td>` : ''}</tr>`;
    }
    body += `<tr class="tot"><th>סה״כ</th>${cs.map(m => `<td>${R.fmtMM(F(m).total)}</td>`).join('')}${hasT ? `<td>${R.fmtMM(truth.total)}</td>` : ''}</tr>`;
    R.$('#bt-hourly').innerHTML = `<div class="scroll"><table class="htable"><thead><tr><th>שעה</th>${cs.map(m => `<th${m.ext ? ' class="imsx"' : ''}>${R.modelHead(m)}</th>`).join('')}${hasT ? '<th><span class="mh"><b>בפועל</b><small>אמת</small></span></th>' : ''}</tr></thead><tbody>${body}</tbody></table></div>`;
  }
  B.rerender = () => { if (last) render(); };
})(window.R);
