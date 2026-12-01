/* Tab 2: hindcast — what did each model predict, 0..7 days ahead, for a window that already happened. */
(function (R) {
  'use strict';
  const B = R.backtest = {};
  const MAX_LEAD = 7;
  const VARS = ['precipitation', 'temperature_2m', 'apparent_temperature'];
  let last = null;
  let tView = 'temp';    // temperature section: temp | feel
  let hView = 'rain';    // hourly detail: rain | temp | feel
  const seg = (attr, cur, opts) => `<div class="seg" role="group">${Object.entries(opts).map(([k, t]) =>
    `<button type="button" ${attr}="${k}" class="${k === cur ? 'on' : ''}" aria-pressed="${k === cur}">${t}</button>`).join('')}</div>`;

  B.init = function (p) {
    const y = R.addDays(R.todayStr(), -1);
    const d = R.$('#bt-date');
    d.max = y; d.min = '2024-01-01';
    d.value = p && p.date && p.date <= y ? p.date : y;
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
    R.$('#bt-out').addEventListener('change', e => { if (e.target.id === 'bt-lead' && last) renderHourly(+e.target.value); });
    R.$('#bt-out').addEventListener('click', e => {
      if (!last) return;
      const t = e.target.closest('[data-tview]'), h = e.target.closest('[data-bhview]');
      const mark = (sel, v) => R.$('#bt-out').querySelectorAll(sel).forEach(b => { const on = b.getAttribute(sel.slice(1, -1)) === v; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
      if (t) { tView = t.dataset.tview; mark('[data-tview]', tView); renderTemp(); }
      if (h) { hView = h.dataset.bhview; mark('[data-bhview]', hView); renderHourly(+R.$('#bt-lead').value); }
    });
    R.onLoc(() => { R.$('#bt-out').innerHTML = ''; last = null; });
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
    const { date, from, to } = B.params();
    const out = R.$('#bt-out');
    if (!date) { out.innerHTML = R.errorBox('בחרו תאריך'); return; }
    if (date >= R.todayStr()) { out.innerHTML = R.errorBox('אפשר לבדוק רק תאריכים שכבר עברו'); return; }
    R.syncURL();
    const loc = R.state.loc, ms = R.activeModels(), truthId = R.$('#bt-truth').value;
    const manualRaw = R.$('#bt-manual').value.trim();
    out.innerHTML = R.loading('מושך את התחזיות שפורסמו לפני ' + R.fullDate(date) + '…');
    try {
      const [prev, truthJ, gauge] = await Promise.all([
        R.allSettled(ms.map(m => [m.id, R.fetchJSON(R.api.previous(loc, m.id, date, date, MAX_LEAD, VARS), { ttl: 36e5 })])),
        R.fetchJSON(R.api.archive(loc, date, date, R.truthModel(truthId), VARS), { ttl: 36e5 }).catch(e => ({ _error: e.message })),
        truthId === 'ims_gauge' ? R.ims.gauge(loc) : null
      ]);
      // forecasts[model][lead] = {vals,total,tvals,avals}
      const fc = {};
      ms.forEach(m => {
        fc[m.id] = [];
        const j = prev[m.id] && !prev[m.id]._error ? prev[m.id] : null;
        const at = (v, L) => R.windowVals(j ? R.series(j, L ? v + '_previous_day' + L : v, m.id) : null, date, from, to);
        for (let L = 0; L <= MAX_LEAD; L++) {
          const vals = at('precipitation', L);
          fc[m.id][L] = { vals, total: R.sumVals(vals, true).total, tvals: at('temperature_2m', L), avals: at('apparent_temperature', L) };
        }
      });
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
        else truth.src = `ERA5 משולב (${gauge ? 'בתחנת ' + gauge.st.he + ' אין נתונים מלאים לשעות האלה' : 'אין תחנה של השמ״מ עד 10 ק״מ, או שאין עדיין נתונים'})`;
      }
      if (manualRaw !== '' && !isNaN(+manualRaw)) {
        truth = { vals: truth.vals.map(() => null), total: +manualRaw, src: 'הזנה ידנית', kind: 'manual' };
      } else if (truth.total == null) {
        const l0 = ms.map(m => fc[m.id][0].total).filter(v => v != null).sort((a, b) => a - b);
        if (l0.length) {
          const med = l0.length % 2 ? l0[(l0.length - 1) / 2] : (l0[l0.length / 2 - 1] + l0[l0.length / 2]) / 2;
          truth = { vals: truth.vals, total: med, src: 'קירוב: חציון תחזיות המודלים מאותו יום (נתוני אמת עדיין לא זמינים)', kind: 'proxy' };
        }
      }
      truth.tvals = tvals; truth.avals = avals;
      const errs = ms.filter(m => prev[m.id] && prev[m.id]._error).map(m => m.he + ': ' + prev[m.id]._error);
      last = { date, from, to, ms, fc, truth, errs };
      render();
    } catch (e) {
      out.innerHTML = R.errorBox('שגיאה: ' + e.message);
    }
  }

  function render() {
    const { date, from, to, ms, fc, truth, errs } = last;
    const thr = R.settings.threshold;
    const out = R.$('#bt-out');
    const tw = truth.total == null ? null : truth.total >= thr;
    const ok = v => v == null || tw == null ? null : (v >= thr) === tw;

    // "Locked in" lead: the earliest lead from which the model stayed correct all the way to the event.
    const summary = ms.map(m => {
      let lock = -1, noOlder = false;
      for (let L = 0; L <= MAX_LEAD; L++) {
        const r = ok(fc[m.id][L].total);
        if (r === true) { lock = L; continue; }
        // Stopped because the model's range ends here (no older runs), not because it was wrong.
        noOlder = r === null && truth.total != null && fc[m.id].slice(L).every(x => x.total == null);
        break;
      }
      const avail = fc[m.id].filter(x => x.total != null).length;
      const errs = fc[m.id].map(x => x.total == null || truth.total == null ? null : Math.abs(x.total - truth.total)).filter(x => x != null);
      const mae = errs.length ? errs.reduce((a, b) => a + b, 0) / errs.length : null;
      // A model that was right in every run it has ranks with those right all week.
      const rank = noOlder && lock >= 0 ? MAX_LEAD : lock;
      return { m, lock, noOlder, rank, avail, mae };
    }).sort((a, b) => b.rank - a.rank || b.lock - a.lock || (a.mae ?? 99) - (b.mae ?? 99));

    const lockTxt = s => s.avail === 0 ? 'אין נתונים לתאריך הזה' :
      s.lock < 0 ? 'טעה גם בתחזית של אותו יום' :
      s.noOlder ? `צדק בכל הריצות שיש לו (טווח המודל מגיע רק עד ${R.leadLabel(s.lock)})` :
      s.lock === 0 ? 'צדק רק בתחזית של אותו יום' :
      `צדק כבר ${R.leadLabel(s.lock)}${s.lock === MAX_LEAD ? ' (ואולי קודם)' : ''} ולא שינה דעה`;

    const rows = [];
    for (let L = MAX_LEAD; L >= 0; L--) {
      const vals = ms.map(m => fc[m.id][L].total);
      const av = vals.filter(v => v != null);
      const k = av.filter(v => v >= thr).length;
      rows.push(`<tr><th>${R.esc(R.leadLabel(L))}</th>${vals.map(v => {
        const c = ok(v);
        return `<td class="${R.iClass(v)}"><span class="mk ${c === true ? 'ok' : c === false ? 'bad' : ''}">${c === true ? '✓' : c === false ? '✗' : ''}</span>${R.fmtMM(v)}</td>`;
      }).join('')}<td class="cons">${av.length ? k + '/' + av.length : '–'}</td></tr>`);
    }

    const series = ms.map(m => ({ name: m.code, color: m.color, values: Array.from({ length: MAX_LEAD + 1 }, (_, i) => fc[m.id][MAX_LEAD - i].total) }));
    const xl = Array.from({ length: MAX_LEAD + 1 }, (_, i) => R.leadShort(MAX_LEAD - i));

    out.innerHTML = `
      <div class="card truth ${tw == null ? '' : tw ? 'is-wet' : 'is-dry'}">
        <div><div class="muted">${R.esc(R.fullDate(date))} · ${R.range(from, to)} · ${R.esc(R.state.loc.name)}</div>
          <div class="tbig">${truth.total == null ? 'אין נתוני אמת' : tw ? 'ירד גשם' : 'נשאר יבש'}
            ${truth.total != null ? `<span>${R.fmtMM(truth.total)} מ״מ</span>` : ''}</div>
          <div class="muted small">מקור: ${R.esc(truth.src || '–')} · סף גשם ${thr} מ״מ לחלון</div></div>
      </div>
      ${truth.total == null ? `<p class="note">אין נתוני אמת לתאריך הזה. הזינו ידנית כמה גשם ירד (שדה ״כמות בפועל״) כדי לסמן מי צדק.</p>` : ''}
      ${truth.kind === 'proxy' ? `<p class="note">שימו לב: ללא נתוני תצפית, התוצאה ״ביום עצמו״ כמעט תמיד תיראה נכונה. השוואת הימים שלפני עדיין משמעותית.</p>` : ''}
      ${errs.length ? `<p class="note">חלק מהמודלים לא החזירו נתונים: ${R.esc(errs.join(' · '))}</p>` : ''}

      <section class="card">
        <h3 class="ch">מי צדק, ומאיזה שלב</h3>
        <ol class="rank">${summary.map(s => `
          <li><span class="sw" style="background:${s.m.color}"></span><b>${R.esc(s.m.he)}</b> <small>${R.esc(s.m.code)}</small>
          <span class="rk-t">${R.esc(lockTxt(s))}</span>
          <span class="rk-e">${s.mae == null ? '' : 'סטייה ממוצעת ' + R.fmtMM(s.mae) + ' מ״מ'}</span></li>`).join('')}</ol>
      </section>

      <section class="card">
        <h3 class="ch">התחזית לחלון, לפי כמה זמן מראש פורסמה</h3>
        <p class="muted small">כל שורה היא הריצה שפורסמה כך וכך ימים לפני השעה המבוקשת. ✓ = צדק לגבי ״גשם / לא גשם״.</p>
        <div class="scroll"><table class="htable bt">
          <thead><tr><th>מתי פורסם</th>${ms.map(m => `<th>${R.modelHead(m)}</th>`).join('')}<th>צופים גשם</th></tr></thead>
          <tbody>${rows.join('')}</tbody></table></div>
      </section>

      <section class="card">
        <h3 class="ch">איך התחזית התפתחה עם הזמן (מ״מ לחלון)</h3>
        ${R.legend(series)}
        <div id="bt-chart" class="chartbox"></div>
        <p class="muted small">ציר הזמן: משמאל — שבוע לפני, מימין — ביום עצמו. הקו המקווקו הוא מה שירד בפועל.</p>
      </section>

      <section class="card">
        <div class="row-between"><h3 class="ch">טמפרטורה: מה נחזה מול מה היה</h3>${seg('data-tview', tView, { temp: 'טמפרטורה', feel: 'מורגש' })}</div>
        <div id="bt-temp"></div>
      </section>

      <section class="card">
        <div class="row-between"><h3 class="ch">פירוט שעתי</h3>
          ${seg('data-bhview', hView, { rain: 'גשם', temp: 'טמפרטורה', feel: 'מורגש' })}
          <label class="inline">ריצה: <select id="bt-lead">${Array.from({ length: MAX_LEAD + 1 }, (_, L) => `<option value="${L}"${L === 1 ? ' selected' : ''}>${R.esc(R.leadLabel(L))}</option>`).join('')}</select></label></div>
        <div id="bt-hourly"></div>
      </section>`;
    renderTemp();
    R.lineChart(R.$('#bt-chart'), { x: xl, series, ref: truth.total != null ? { value: truth.total, label: 'בפועל ' + R.fmtMM(truth.total) + ' מ״מ' } : null, yFmt: v => +v.toFixed(1) });
    renderHourly(1);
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
    for (let L = MAX_LEAD; L >= 0; L--) {
      rows.push(`<tr><th>${R.esc(R.leadLabel(L))}</th>${ms.map(m => {
        const f = fc[m.id][L][key], mean = R.mean(f), e = has ? tErr(f, act) : null;
        if (L === 1 && e != null && (!best || e < best.e)) best = { m, e };
        return `<td class="tcell">${R.fmtT(mean)}${e == null ? '' : `<small class="${errCls(e)}">סטייה ${e.toFixed(1)}°</small>`}</td>`;
      }).join('')}</tr>`);
    }
    R.$('#bt-temp').innerHTML = `
      <p>${has ? `בפועל: <b>ממוצע ${R.fmtT(R.mean(av))}</b>, בין <span dir="ltr">${R.fmtT(Math.min(...av))}</span> ל-<span dir="ltr">${R.fmtT(Math.max(...av))}</span>
        <span class="muted small">(${R.esc(R.TRUTH_SOURCES.find(t => t.id === R.$('#bt-truth').value).he)})</span>`
        : '<span class="muted">אין עדיין נתוני אמת לטמפרטורה בתאריך הזה (ERA5 מתעדכן בעיכוב של כ-5 ימים). מוצגות רק התחזיות.</span>'}</p>
      ${best ? `<p class="small">הכי קרוב בתחזית מיום לפני: <b>${R.esc(best.m.he)}</b> <small>${R.esc(best.m.code)}</small>, עם סטייה ממוצעת של ${best.e.toFixed(1)}° לשעה.</p>` : ''}
      <div class="scroll"><table class="htable bt">
        <thead><tr><th>מתי פורסם</th>${ms.map(m => `<th>${R.modelHead(m)}</th>`).join('')}</tr></thead>
        <tbody>${rows.join('')}</tbody></table></div>
      <p class="muted small">בכל תא: ממוצע הטמפרטורה ${tView === 'feel' ? 'המורגשת ' : ''}שנחזתה לחלון${has ? ', ומתחתיו בכמה מעלות התחזית טעתה בממוצע בכל שעה' : ''}.
        ${tView === 'feel' ? '״מורגש״ משקלל טמפרטורה, לחות, רוח ושמש.' : ''} ״בפועל״ הוא ממוצע של משבצת ברוחב קילומטרים ולא תחנת מדידה, ולכן ייתכן הבדל של מעלה או שתיים.</p>`;
  }

  function renderHourly(L) {
    const { from, to, ms, fc, truth } = last;
    if (hView !== 'rain') {
      const key = hView === 'temp' ? 'tvals' : 'avals', act = truth[key] || [];
      const hasA = act.some(v => v != null);
      let tb = '';
      for (let h = from; h < to; h++) {
        const i = h - from;
        tb += `<tr><th>${R.hh(h)}</th>${ms.map(m => { const v = fc[m.id][L][key][i]; const d = v == null || act[i] == null ? null : Math.abs(v - act[i]);
          return `<td class="${errCls(d)}">${R.fmtT(v)}</td>`; }).join('')}${hasA ? `<td class="truthc"><b>${R.fmtT(act[i])}</b></td>` : ''}</tr>`;
      }
      R.$('#bt-hourly').innerHTML = `<div class="scroll"><table class="htable"><thead><tr><th>שעה</th>${ms.map(m => `<th>${R.modelHead(m)}</th>`).join('')}${hasA ? '<th><span class="mh"><b>בפועל</b><small>אמת</small></span></th>' : ''}</tr></thead><tbody>${tb}</tbody></table></div>
        ${hasA ? '<p class="muted small">צבע המספר: ירוק = פחות ממעלה מהאמת, כתום = עד 2 מעלות, אדום = יותר.</p>' : ''}`;
      return;
    }
    const hasT = truth.vals.some(v => v != null);
    let body = '';
    for (let h = from; h < to; h++) {
      const i = h - from;
      body += `<tr><th>${R.hh(h)}</th>${ms.map(m => { const v = fc[m.id][L].vals[i]; return `<td class="${R.iClass(v)}">${R.iCell(v)}</td>`; }).join('')}${hasT ? `<td class="${R.iClass(truth.vals[i])} truthc">${R.iCell(truth.vals[i])}</td>` : ''}</tr>`;
    }
    body += `<tr class="tot"><th>סה״כ</th>${ms.map(m => `<td>${R.fmtMM(fc[m.id][L].total)}</td>`).join('')}${hasT ? `<td>${R.fmtMM(truth.total)}</td>` : ''}</tr>`;
    R.$('#bt-hourly').innerHTML = `<div class="scroll"><table class="htable"><thead><tr><th>שעה</th>${ms.map(m => `<th>${R.modelHead(m)}</th>`).join('')}${hasT ? '<th><span class="mh"><b>בפועל</b><small>אמת</small></span></th>' : ''}</tr></thead><tbody>${body}</tbody></table></div>`;
  }
  B.rerender = () => { if (last) render(); };
})(window.R);
