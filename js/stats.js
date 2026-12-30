/* Tab 3: verification statistics over a period — agreement between models and who is right when they disagree. */
(function (R) {
  'use strict';
  const S = R.stats = {};
  const MAX_LEAD = 7;
  const DATA_START = '2024-02-04'; // first day every core model has 1-7-day-old runs in the Previous Runs API
  const WINTER_PERIODS = ['season', 'season2', 'all'];
  const isWinter = d => { const mo = +d.slice(5, 7); return mo >= 10 || mo <= 4; }; // rainy season: Oct–Apr
  let res = null, lead = 1, metric = 'cont';
  const SMALL = 30;  // fewer contested days than this: the headline says the sample is small
  let runId = 0;  // a newer run, or a change of place, makes an older run that is still loading drop its result

  const METRICS = {
    cont: { he: 'צדק בימי מחלוקת', fmt: v => Math.round(v * 100) + '%', max: 1, better: 'high' },
    acc: { he: 'דיוק כללי (ימים לא טריוויאליים)', fmt: v => Math.round(v * 100) + '%', max: 1, better: 'high' },
    csi: { he: 'CSI – ציון פגיעה', fmt: v => v.toFixed(2), max: 1, better: 'high' },
    pod: { he: 'זיהוי ימי גשם (POD)', fmt: v => Math.round(v * 100) + '%', max: 1, better: 'high' },
    far: { he: 'אזעקות שווא (FAR)', fmt: v => Math.round(v * 100) + '%', max: 1, better: 'low' },
    mae: { he: 'סטייה ממוצעת בימי גשם (מ״מ)', fmt: v => v.toFixed(1), better: 'low' },
    sc: { get he() { return 'ציון ממוצע · ' + R.SCORE_MODES[R.scoreMode()].he; }, fmt: v => Math.round(v * 100) + '%', max: 1, better: 'high' }
  };

  const ratio = (a,b) => b ? Math.round(100*a/b)+'%' : '–';
  const period = g => R.esc(R.ddmm(g.first)) + ' עד ' + R.esc(R.ddmm(g.last)) + ' · ' + Number(g.days) + ' ימים';
  S.modelReport = function (g, field) {
    if (!g?.n) return '<p>עדיין אין מספיק נתונים משותפים לטווח הזה.</p>';
    const rows = g.scores.map((s,i) => {
      const [h,m,f] = field === 'rain' ? [s.hit,s.miss,s.false] : s[field];
      const name = R.CORE_MODELS[i]?.he || 'רוב המודלים';
      return `<tr><th>${name}</th><td>${ratio(h,h+m)}</td><td>${ratio(f,h+f)}</td>
        <td>${ratio(h,h+m+f)}</td><td>${Number(s.mae).toFixed(2)}</td></tr>`;
    }).join('');
    const vote = g.scores[5];
    return `<p>${period(g)} · ${Number(g.n).toLocaleString('he-IL')} שעות תחנה</p>
      <div class="scroll"><table class="htable"><thead><tr><th>מודל</th><th>זיהוי<br>גשם</th><th>אזעקות<br>שווא</th><th>ציון<br>CSI</th><th>שגיאה<br>במ״מ</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
      <p class="muted small">זיהוי מתוך השעות הגשומות, אזעקות שווא מתוך תחזיות הגשם. ציון גבוה משקף יותר פגיעות ופחות החמצות ואזעקות שווא. השגיאה המוחלטת הממוצעת מחושבת בכל השעות. כמות הגשם בשורת הרוב היא החציון.</p>
      ${field === 'rain' && g.starts && g.stops ? `<p>רוב המודלים זיהו בשעה הנכונה ${Number(vote.start)} מתוך ${Number(g.starts)} התחלות גשם ו־${Number(vote.stop)} מתוך ${Number(g.stops)} הפסקות.</p>` : ''}
      <details><summary>מה קרה כשהמודלים הסכימו?</summary>
        <p class="muted small">לפחות 0.1 מ״מ בשעה. תחנות ושעות סמוכות עשויות לתאר את אותו ממטר.</p>
        ${g.votes.map(([w,n],k) => n ? `<div>${k} מתוך 5 צפו גשם · ירד ב־${ratio(w,n)} מ־${Number(n)} שעות תחנה</div>` : '').join('')}
        <p class="muted small">חלוקה לפי קווי רוחב 31.5 ו־32.5. הבדיקה כוללת עד 90 יום. הבדיקה לפי מקום בהמשך הדף נפרדת ומשתמשת בארכיון ארוך יותר למודל האירופי.</p>
      </details>`;
  };

  S.radarReport = function (r) {
    if (!r?.gaps || !r.table) return '';
    const g = r.gaps;
    const line = (name,dry,n) => n ? `<p>${name} · ${Number(dry)} מתוך ${Number(n)} הפוגות נותרו יבשות.</p>` : '';
    const pairs = [15,30,45,60].map(l => {
      const a = r.table['adjusted-'+l];
      return a?.n ? `<tr><th>${l} דק׳</th><td>${Number(a.n)}</td><td>${Number(a.base).toFixed(4)}</td><td>${Number(a.live).toFixed(4)}</td></tr>` : '';
    }).join('');
    return `<details><summary>אימות מכ״ם והפוגות · כל הארץ</summary>
      <p>${period(r)} · ${Number(r.issues)} סריקות</p>
      ${r.timing?.starts > 0 && r.timing.stops > 0 ? `<p>באותו צעד של חמש דקות זוהו ${Number(r.timing.start)} מתוך ${Number(r.timing.starts)} התחלות ו־${Number(r.timing.stop)} מתוך ${Number(r.timing.stops)} הפסקות. כל תחזית נבדקת בנפרד.</p>` : ''}
      <p>בשחזור ההמלצה בזמן פרסום הסריקה נמצאו ${Number(g.offered)} הפוגות ליד התחנות. רק הפוגות עם כיסוי מלא נבדקו בכל מקור.</p>
      ${line('סריקות מכ״ם',g.radarDry,g.radar)}${line('מדי גשם',g.gaugeDry,g.gauge)}
      ${pairs ? `<p>שגיאת ההסתברות במקרים שבהם כיוון התנועה השפיע על התחזית. במדד ברייר ערך נמוך יותר טוב.</p>
      <div class="scroll"><table class="htable"><thead><tr><th>טווח</th><th>בדיקות</th><th>בלי התאמה</th><th>עם התאמה</th></tr></thead><tbody>${pairs}</tbody></table></div>` : ''}
      <p class="muted small">החלונות עשויים לחפוף. מכ״ם נבדק בסף 0.2 מ״מ לשעה. בתחנה נבדקו רק חלונות החופפים במדויק למדידות של עשר דקות, וכל כמות גשם נספרה.</p></details>`;
  };
  S.fitReport = function (group, width, threshold, zone) {
    const fit = group?.fits?.[width+'-'+threshold];
    if (!fit) return '<p>עדיין אין מספיק ימי גשם או מדידות משותפות לבדיקה בחלון הזה.</p>';
    const brier = v => Number.isFinite(v) ? v.toFixed(4) : '–';
    const delta = fit.raw > 0 ? Math.round(1000*(1-fit.score/fit.raw))/10 : null;
    const method = fit.method === 'weighted' ? 'משקל נפרד לכל מודל' : 'מספר המודלים שצפו גשם';
    const weights = fit.weights?.map((v,i) => R.CORE_MODELS[i].he+' '+Math.round(100*v)+'%').join(' · ');
    const date = d => R.esc(String(d).split('-').reverse().join('.'));
    const scope = {all:'כל הארץ',north:'צפון',center:'מרכז',south:'דרום'}[zone] || '';
    const outcome = fit.enabled ? 'השגיאה ירדה ב־'+delta+'%' : 'השיטה לא עברה את תנאי ההפעלה';
    return `<p><b>${scope} · ${outcome}</b><br>השיטה שנבחרה לבדיקה מבוססת על ${method}.</p>
      <p class="small">בבדיקה הסופית מ־${date(fit.testFrom)} עד ${date(fit.testTo)} נבדקו ${Number(fit.n).toLocaleString('he-IL')} חלונות בתחנות, ובהם ${Number(fit.wetDays)} ימים שבהם הגשם הגיע לסף.</p>
      <p class="small">שגיאת הסתברות (ברייר, נמוך יותר עדיף)<br>
      הצבעה שווה · ${brier(fit.raw)}<br>כיול לפי מספר המודלים · ${brier(fit.frequency)}<br>כיול עם משקלים · ${brier(fit.weighted)}</p>
      ${weights ? `<p class="muted small">משקלים יחסיים בשיטה המשוקללת בלבד · ${weights}. האחוזים מעוגלים.</p>` : ''}
      <p class="muted small">למידה מ־${date(fit.trainFrom)} עד ${date(fit.trainTo)} על ${Number(fit.trainN).toLocaleString('he-IL')} חלונות. בחירת השיטה נעשתה ב־${Number(fit.tuneN).toLocaleString('he-IL')} חלונות מאוחרים יותר, לפני הבדיקה הסופית.
      ${zone==='all' ? 'הסיכום הארצי משמש להשוואה. בתחזית משתמשים בכיול של האזור.' : ''}
      ${width>1 ? 'החלונות מתחילים מחצות במרווחים קבועים. התחזית לכל שעה שוחזרה בנפרד, ולכן התוצאה משמשת להשוואה בלבד.' : 'הכיול חל על חמשת המודלים בלבד. אחוזי האנסמבל מחושבים בנפרד.'}</p>`;
  };

  S.refreshChecks = async function () {
    const panel = R.$('#auto-checks');
    if (!panel) return;
    const draw = groups => {
      const region = R.$('#check-region').value, select = R.$('#check-lead');
      for (const option of select.options) {
        option.hidden = option.disabled = !groups[region + '-' + option.value]?.n;
      }
      if (!groups[region + '-' + select.value]?.n) select.value = '1';
      const group = groups[region + '-' + select.value];
      R.$('#check-result').innerHTML = S.modelReport(group,R.$('#check-rain').value);
      const result = R.$('#fit-result');
      if (result) result.innerHTML = S.fitReport(group,+R.$('#fit-hours').value,+R.$('#fit-mm').value,region);
    };
    const groups = await R.checks.load();
    if (!groups) return;
    panel.hidden = false;
    panel.onchange = () => draw(groups);
    draw(groups);
    try {
      const radar = await R.fetchJSON('ims/radar/skill.json', {ttl: 1800000});
      R.$('#check-radar').innerHTML = S.radarReport(radar);
    } catch { /* report appears once there are mature forecasts */ }
  };

  S.init = function () {
    R.$('#st-truth').innerHTML = R.TRUTH_SOURCES.map(t => `<option value="${t.id}">${R.esc(t.he)}</option>`).join('');
    R.$('#st-from-h').innerHTML = R.hourOptions(0, 23, 0);
    R.$('#st-to-h').innerHTML = R.hourOptions(1, 24, 24);
    const end = R.addDays(R.todayStr(), R.$('#st-truth').value === 'ims_gauge' ? -1 : -6);
    R.$('#st-start').value = R.addDays(end, -89); R.$('#st-end').value = end;
    R.$('#st-start').min = R.$('#st-end').min = DATA_START;
    R.$('#st-start').max = R.$('#st-end').max = R.addDays(R.todayStr(), -1);
    R.$('#st-truth').addEventListener('change', syncPeriod);
    R.$('#st-period').addEventListener('change', syncPeriod);
    syncPeriod();
    R.$('#st-form').addEventListener('submit', e => { e.preventDefault(); run(); });
    R.$('#st-out').addEventListener('click', e => {
      const chip = e.target.closest('[data-lead]');
      if (chip) { lead = +chip.dataset.lead; render(); return; }
      const day = e.target.closest('[data-day]');
      if (day && res) R.backtest.open(day.dataset.day, res.from, res.to);
    });
    R.$('#st-out').addEventListener('change', e => { if (e.target.id === 'st-metric') { metric = e.target.value; render(); } });
    R.onLoc(() => { runId++; R.$('#st-out').innerHTML = ''; res = null; });
  };

  function syncPeriod() {
    const v = R.$('#st-period').value, end = R.addDays(R.todayStr(), R.$('#st-truth').value === 'ims_gauge' ? -1 : -6);
    R.$('#st-custom').hidden = v !== 'custom';
    if (v === 'custom') return;
    if (WINTER_PERIODS.includes(v)) {
      // Rainy seasons run Oct 1 – Apr 30. The latest one counts once it has a month of data.
      const t = R.todayStr(); const y = +t.slice(0, 4), mo = +t.slice(5, 7);
      let sy = mo >= 10 ? y : y - 1;
      const endOf = s => { const e = (s + 1) + '-04-30'; return e < end ? e : end; };
      if (R.daysBetween(sy + '-10-01', endOf(sy)) < 30) sy--;
      const first = v === 'season' ? sy : v === 'season2' ? sy - 1 : 2023;
      const s = first + '-10-01';
      R.$('#st-start').value = s < DATA_START ? DATA_START : s;
      R.$('#st-end').value = endOf(sy);
      return;
    }
    R.$('#st-start').value = R.addDays(end, -(+v) + 1); R.$('#st-end').value = end;
  }

  async function run() {
    const me = ++runId;
    const out = R.$('#st-out');
    const start = R.$('#st-start').value, end = R.$('#st-end').value;
    const from = +R.$('#st-from-h').value, to = +R.$('#st-to-h').value;
    if (!start || !end || start > end) { out.innerHTML = R.errorBox('טווח תאריכים לא תקין'); return; }
    if (to <= from) { out.innerHTML = R.errorBox('שעת הסיום חייבת להיות אחרי שעת ההתחלה'); return; }
    if (start < DATA_START) { out.innerHTML = R.errorBox('הנתונים מתחילים ב-' + R.ddmm(DATA_START) + '.' + DATA_START.slice(0, 4)); return; }
    const winterOnly = WINTER_PERIODS.includes(R.$('#st-period').value);
    const loc = R.state.loc, ms = R.activeModels(), truthId = R.$('#st-truth').value;
    const lastDay = to >= 24 ? R.addDays(end, 1) : end;  // rain of 23:00-24:00 is stamped 00:00 the next day
    // One request per model plus the truth: each can take many seconds over a long period, so show which have arrived.
    const nDays = R.daysBetween(start, end) + 1;
    const parts = ms.map(m => ({ t: m.he, done: false })).concat([{ t: 'מה ירד בפועל', done: false }]);
    const draw = () => {
      if (me !== runId) return;
      const k = parts.filter(x => x.done).length;
      out.innerHTML = `<div class="state prog"><div class="prog-top"><span class="spin"></span>מושך ${nDays} ימים × ${ms.length} מודלים × ${MAX_LEAD + 1} זמני תחזית · ${k} מתוך ${parts.length}</div>` +
        `<span class="bar"><i style="width:${Math.max(4, 100 * k / parts.length)}%"></i></span>` +
        `<div class="prog-list">${parts.map(x => `<span class="${x.done ? 'ok' : ''}">${x.done ? '✓' : '…'} ${R.esc(x.t)}</span>`).join('')}</div>` +
        `${nDays > 400 ? `<span class="muted small">בטווח ארוך זה עשוי לקחת ${nDays > 700 ? 'דקה או שתיים' : 'עד חצי דקה'}.</span>` : ''}</div>`;
    };
    const track = (i, p) => { p.then(() => { parts[i].done = true; draw(); }, () => { parts[i].done = true; draw(); }); return p; };
    draw();
    try {
      const [prev, truthJ, gauge, imsL, gL, other] = await Promise.all([
        R.allSettled(ms.map((m, i) => [m.id, track(i, R.fetchJSON(R.api.previous(loc, m.id, start, lastDay, MAX_LEAD), { ttl: 36e5 }))])),
        track(ms.length, R.fetchJSON(R.api.archive(loc, start, lastDay, R.truthModel(truthId)), { ttl: 36e5 }).catch(e => { if (truthId === 'ims_gauge') return null; throw e; })),
        truthId === 'ims_gauge' ? R.ims.gauge(loc) : null,
        R.ims.leads(loc),
        R.google.leads(loc),
        from === 0 && to === 24 && truthId === 'ims_gauge' ? comparison(loc,start,end) : null
      ]);
      if (me !== runId) return;
      const args = { loc, start, end, from, to, ms, prev, truthJ, truthId, winterOnly, gauge, imsL, gL, other };
      res = compute(args);
      res.args = args;
      res.errs = ms.filter(m => prev[m.id]._error).map(m => m.he + ': ' + prev[m.id]._error);
      if (!res.byLead[1].cls.used) throw new Error('לא התקבלו נתוני אמת לתקופה הזו. נסו מקור אמת אחר או תקופה מוקדמת יותר.');
      saveSkill();
      render();
    } catch (e) {
      if (me === runId) out.innerHTML = R.errorBox('שגיאה: ' + e.message);
    }
  }

  async function comparison(loc,start,end) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const get = async key => {
      const r = await fetch('ims/history/' + key + '.json', { signal:controller.signal });
      if (!r.ok) throw Error('station');
      return r.json();
    };
    try {
      const sites = await get('agro');
      const s = R.historyView.candidates(sites,loc,'rain',start,end).find(x => x.km <= 15 && /^agro-[a-z0-9_-]+$/i.test(x.key));
      if (!s) return null;
      const [rows, radar] = await Promise.all([get(s.key), get('radar').catch(() => ({}))]);
      return {s, rows:R.historyView.unpack(rows), radar};
    } catch { return null; }
    finally { clearTimeout(timer); }
  }

  function dailyAudit(other, days, ms, F, L) {
    if (!other) return '';
    const {rows,s,radar} = other;
    const valid = days.map((d,i) => i).filter(i => Number.isFinite(rows[days[i]]?.rain));
    const common = valid.filter(i => ms.every(m => Number.isFinite(F[m.id][L][i])));
    const score = (indices, pred) => {
      const errors = indices.map(i => pred(i) - rows[days[i]].rain);
      const mean = arr => (arr.reduce((a,b) => a+b,0)/arr.length).toFixed(2);
      return mean(errors.map(Math.abs)) + ' מ״מ · הטיה ' + mean(errors) + ' מ״מ';
    };
    if (!common.length) return '';
    const rd = valid.filter(i => Number.isFinite(radar[days[i]]?.[s.key]));
    return `<details><summary>בדיקה נוספת מול ${R.esc(s.he)} · ${common.length} ימים</summary>
      <p>משרד החקלאות דרך גרסאות לעם · ${s.km.toFixed(1)} ק״מ. שגיאה מוחלטת ממוצעת בסכום היומי בימים משותפים. הטיה חיובית מציינת תחזית גבוהה מהמדידה. הבדיקה נפרדת מהדירוג השעתי.</p>
      ${ms.map(m => '<div>'+R.esc(m.he)+' · '+score(common,i => F[m.id][L][i])+'</div>').join('')}
      ${rd.length ? '<p>סכום תחזיות מכ״ם לשעה קדימה ב־'+rd.length+' ימים מלאים · '+score(rd,i => radar[days[i]][s.key])+'</p>' : ''}</details>`;
  }

  function blank() { return { n: 0, hit: 0, miss: 0, fa: 0, cn: 0, contN: 0, contOK: 0, ntN: 0, ntOK: 0, aeSum: 0, aeN: 0, scSum: 0, scN: 0 }; }

  function compute({ start, end, from, to, ms, prev, truthJ, truthId, winterOnly, gauge, imsL, gL, other }) {
    const thr = R.settings.threshold, mode = R.scoreMode();
    const days = R.dateRange(start, end).filter(d => !winterOnly || isWinter(d));
    const tSer = R.series(truthJ, 'precipitation', R.truthModel(truthId));
    // A day uses the IMS gauge when it has every hour of the window, otherwise ERA5 (never a mix within a day).
    let gaugeDays = 0;
    const TV = [];  // the actual rain hour by hour, for the score
    const T = days.map(d => {
      const gv = gauge ? R.windowVals(gauge.ser, d, from, to) : null, g = gv ? R.sumVals(gv, true).total : null;
      if (g != null) { gaugeDays++; TV.push(gv); return g; }
      const ev = R.windowVals(tSer, d, from, to);
      TV.push(ev);
      return R.sumVals(ev, true).total;
    });
    const gaugeNote = truthId !== 'ims_gauge' ? '' : gauge
      ? `״מה קרה בפועל״: ${gaugeDays} מתוך ${days.length} הימים לפי מד הגשם של השמ״מ ב${gauge.st.he} (${Math.round(gauge.km)} ק״מ, מקור: השירות המטאורולוגי), בשאר הימים נעשה שימוש ב־ERA5 רק כשיש נתונים.`
      : '״מה קרה בפועל״: לפי ERA5, כי אין תחנה של השמ״מ עד 15 ק״מ או שאין עדיין נתונים.';
    const F = {}, FV = {};
    ms.forEach(m => {
      F[m.id] = []; FV[m.id] = [];
      const j = prev[m.id];
      for (let L = 0; L <= MAX_LEAD; L++) {
        const ser = j && !j._error ? R.series(j, L ? 'precipitation_previous_day' + L : 'precipitation', m.id) : null;
        FV[m.id][L] = days.map(d => R.windowVals(ser, d, from, to));
        F[m.id][L] = FV[m.id][L].map(v => R.sumVals(v, true).total);
      }
    });
    // IMS and Google (archived on our server since Dec 2026): scored on the same days and truth, but they take no
    // part in what makes a day contested, in the vote or in the calibration, so the models' results stay the same.
    const EXT = [[R.IMS_COL, imsL, 1], [R.GOOGLE_COL, gL, 0]].filter(x => x[1]).map(([col, src, minL]) => {
      const V = Array.from({ length: MAX_LEAD + 1 }, (_, L) => days.map(d => L < minL || to > 24 ? null : R.windowVals({ get: (dd, h) => src.rain(L, dd, h) }, d, from, to)));
      return { col, src, V, T: V.map(a => a.map(v => v ? R.sumVals(v, true).total : null)) };
    });
    const byLead = [];
    for (let L = 0; L <= MAX_LEAD; L++) {
      const st = {}; ms.forEach(m => { st[m.id] = blank(); });
      EXT.forEach(x => { st[x.col.id] = blank(); });
      st.majority = Object.assign(blank(), { vote: true });  // a yes/no vote with no amount, so no error in mm
      // Calibrate over the models that have data at this lead (some, e.g. ARPEGE, don't reach 4+ days).
      const calMs = ms.filter(m => F[m.id][L].some(v => v != null));
      const calib = Array.from({ length: calMs.length + 1 }, () => [0, 0]);
      const pairs = {}; ms.forEach(a => ms.forEach(b => { pairs[a.id + '|' + b.id] = [0, 0]; }));
      const cls = { allDry: 0, allWet: 0, split: 0, obsWet: 0, used: 0 };
      const contested = [];
      days.forEach((d, i) => {
        const t = T[i]; if (t == null) return;
        const tw = t >= thr;
        const vals = ms.map(m => F[m.id][L][i]);
        const av = ms.filter((m, k) => vals[k] != null);
        if (av.length < 2) return;
        cls.used++; if (tw) cls.obsWet++;
        const yes = ms.filter((m, k) => vals[k] != null && vals[k] >= thr);
        const isSplit = yes.length > 0 && yes.length < av.length;
        const trivial = !tw && yes.length === 0;
        if (yes.length === 0) cls.allDry++; else if (!isSplit) cls.allWet++; else cls.split++;
        if (calMs.every(m => F[m.id][L][i] != null)) { const k = calMs.filter(m => F[m.id][L][i] >= thr).length; calib[k][1]++; if (tw) calib[k][0]++; }
        const score = (s, v, fv) => {
          const w = v >= thr; s.n++;
          if (!trivial && fv) { const j = R.scoreFc({ vals: fv, total: v }, { vals: TV[i], total: t }, mode, thr); if (j) { s.scSum += j.s; s.scN++; } }
          if (w && tw) s.hit++; else if (!w && tw) s.miss++; else if (w && !tw) s.fa++; else s.cn++;
          if (isSplit) { s.contN++; if (w === tw) s.contOK++; }
          if (!trivial) { s.ntN++; if (w === tw) s.ntOK++; }
          if ((tw || w) && !s.vote) { s.aeSum += Math.abs(v - t); s.aeN++; }
        };
        ms.forEach((m, k) => { if (vals[k] != null) score(st[m.id], vals[k], FV[m.id][L][i]); });
        score(st.majority, yes.length * 2 > av.length ? thr : 0); // majority vote as a pseudo-model
        EXT.forEach(x => { if (x.T[L][i] != null) score(st[x.col.id], x.T[L][i], x.V[L][i]); });
        if (!trivial) ms.forEach((a, ka) => ms.forEach((b, kb) => {
          if (vals[ka] == null || vals[kb] == null) return;
          const p = pairs[a.id + '|' + b.id]; p[1]++; if ((vals[ka] >= thr) === (vals[kb] >= thr)) p[0]++;
        }));
        if (isSplit) contested.push({ d, t, vals, ext: EXT.map(x => x.T[L][i]) });
      });
      Object.values(st).forEach(s => {
        s.cont = s.contN ? s.contOK / s.contN : null;
        s.acc = s.ntN ? s.ntOK / s.ntN : null;
        s.csi = s.hit + s.miss + s.fa ? s.hit / (s.hit + s.miss + s.fa) : null;
        s.pod = s.hit + s.miss ? s.hit / (s.hit + s.miss) : null;
        s.far = s.hit + s.fa ? s.fa / (s.hit + s.fa) : null;
        s.mae = s.aeN ? s.aeSum / s.aeN : null;
        s.bias = s.hit + s.miss ? (s.hit + s.fa) / (s.hit + s.miss) : null;
        s.sc = s.scN ? s.scSum / s.scN : null;
      });
      byLead.push({ audit: dailyAudit(other,days,ms,F,L), st, calib, calMs, pairs, cls, contested });
    }
    return { start, end, from, to, ms, days, T, byLead, truthId, thr, winterOnly, gaugeNote, mode,
      ext: EXT.map(x => ({ col: x.col, place: x.src.place, km: x.src.km, from: x.src.from, minL: x.col.id === 'ims' ? 1 : 0 })) };
  }

  function saveSkill() {
    const L1 = res.byLead[1];
    // One entry per lead, so a forecast window 3 days away is judged by how models did 3 days ahead.
    const byLead = res.byLead.map(B => {
      const l = leader(B, res.ms);
      return { best: l && l.ids.length ? l.ids : null, calib: B.calib, nModels: B.calMs.length };
    });
    R.store.set('skill:' + R.locKey(res.args.loc), {
      v: 2, byLead, calib: L1.calib, nModels: L1.calMs.length,
      period: [res.start, res.end], thr: res.thr, hours: [res.from, res.to]
    });
    R.forecast.rerender();
  }

  /**
   * Is model a better than model r on contested days? Compares them on the same days:
   * b = days only a got right, c = days only r got right. With no real difference b and c are a
   * coin flip, so the gap must exceed about two standard deviations (b - c >= 2·√(b + c)).
   */
  function pair(B, a, r) {
    let b = 0, c = 0;
    B.contested.forEach(x => {
      const va = x.vals[a.k], vr = x.vals[r.k];
      if (va == null || vr == null) return;
      const tw = x.t >= res.thr, okA = (va >= res.thr) === tw, okR = (vr >= res.thr) === tw;
      if (okA && !okR) b++; else if (okR && !okA) c++;
    });
    return { b, c, clear: b + c >= 4 && b - c >= 2 * Math.sqrt(b + c) };
  }

  /**
   * The leading model(s) on contested days at one lead. `ids` gets a ★ in the forecast:
   * one model that clearly beats every other, or two that are close to each other but each
   * clearly beat all the rest. Anything less clear-cut gets no star.
   */
  function leader(B, ms) {
    const cand = ms.map((m, k) => ({ id: m.id, k, s: B.st[m.id] })).filter(x => x.s.contN >= 5)
      .sort((a, b) => b.s.cont - a.s.cont);
    if (!cand.length) return null;
    const [a, r] = cand;
    if (!r) return { id: a.id, ids: [], clear: false };
    const p = pair(B, a, r);
    const out = { id: a.id, runner: r.id, b: p.b, c: p.c, ids: [] };
    const rest = cand.slice(2);
    if (p.clear) out.ids = [a.id];
    else if (rest.length && rest.every(x => pair(B, a, x).clear && pair(B, r, x).clear)) out.ids = [a.id, r.id];
    out.clear = out.ids.length > 0;
    return out;
  }

  /** Where IMS and Google stand: they are new, so say how much of them there is. */
  function imsNote(B) {
    return res.ext.map(x => {
      const s = B.st[x.col.id], where = `ל${R.esc(x.place.name)}${x.km >= 1.5 ? ` (${Math.round(x.km)} ק״מ)` : ''}`;
      const since = `התחזיות של ${x.col.he} ${where} נשמרות אצלנו מאז ${R.ddmm(x.from)}.${x.from.slice(0, 4)}`;
      if (lead < x.minL) return `<p class="muted small">${since}. אין להן גרסה ״ביום עצמו״, ולכן הן מופיעות רק מ״יום לפני״ והלאה.</p>`;
      return `<p class="muted small">${since}, ולכן ${s.contN ? `יש רק ${s.contN} ימי מחלוקת בתקופה` : 'עדיין אין ימי מחלוקת בתקופה'}${s.contN && s.contN < SMALL ? ', מעט מדי כדי לדרג' : ''}. ${x.col.he} מוצג ראשון, אבל לא משפיע על הגדרת ימי המחלוקת, על הצבעת הרוב ועל הכוכב.</p>`;
    }).join('');
  }

  const bar = (v, max, color) => `<span class="bar"><i style="width:${v == null ? 0 : Math.max(1, 100 * v / max)}%;${color ? 'background:' + color : ''}"></i></span>`;

  function render() {
    if (!res) return;
    const out = R.$('#st-out');
    const { ms, byLead, thr } = res;
    const B = byLead[lead];
    const c = B.cls;
    const extRows = res.ext.filter(x => B.st[x.col.id].n).map(x => ({ name: x.col.he, code: x.col.code, color: x.col.color, s: B.st[x.col.id], maj: true, ims: true }));
    const rows = extRows.concat(ms.map(m => ({ name: m.he, code: m.code, color: m.color, s: B.st[m.id] })))
      .concat([{ name: 'רוב המודלים', code: 'הצבעה', color: '#94a3b8', s: B.st.majority, maj: true }]);
    // IMS and Google go first, apart from the ranking below them, so a handful of days can't read as a winner
    const board = rows.filter(r => r.ims && r.s.contN).concat(rows.filter(r => r.s.contN && !r.ims).sort((a, b) => b.s.cont - a.s.cont));
    const M = B.calMs.length;
    const calOut = ms.filter(m => !B.calMs.includes(m));
    const calibMax = Math.max(1, ...B.calib.map(x => x[1]));
    const winner = board.find(r => !r.maj);
    const lead1 = leader(B, ms);
    const nameOf = id => ms.find(m => m.id === id).he;
    const horizon = lead === 0 ? 'להיום' : lead === 1 ? 'למחר' : `ל-${lead} ימים קדימה`;
    const caveat = !lead1 || !lead1.runner ? ''
      : lead1.ids.length === 1
      ? `<p class="small">★ הפער מהמודל ה${R.esc(nameOf(lead1.runner))} גדול מספיק כדי לא להיות מקרי, ולכן בלשונית ״תחזית״ המודל ה${R.esc(nameOf(lead1.id))} מסומן בכוכב בתחזיות ${horizon}.</p>`
      : lead1.ids.length === 2
      ? `<p class="small">★ בין ה${R.esc(nameOf(lead1.id))} ל${R.esc(nameOf(lead1.runner))} אין מנצח ברור (${lead1.b} מול ${lead1.c} בימים שרק אחד מהם צדק), אבל שניהם עדיפים על שאר המודלים בפער שקשה להסביר במקריות. לכן בלשונית ״תחזית״ שניהם מסומנים בכוכב בתחזיות ${horizon}.</p>`
      : `<p class="small">הפער מהמודל ה${R.esc(nameOf(lead1.runner))} קטן מכדי לקבוע, והוא עשוי להיות מקרי: בימים שרק אחד מהשניים צדק, ה${R.esc(nameOf(lead1.id))} צדק ${lead1.b} פעמים וה${R.esc(nameOf(lead1.runner))} ${lead1.c}. גם יחד הם לא עדיפים בבירור על כל השאר, ולכן אין כוכב בתחזיות ${horizon}.</p>`;

    // lead curve
    const met = METRICS[metric];
    const series = ms.map(m => ({ name: m.code, color: m.color, values: Array.from({ length: MAX_LEAD }, (_, i) => byLead[MAX_LEAD - i].st[m.id][metric]) }));
    series.push({ name: 'רוב', color: '#94a3b8', dash: true, values: Array.from({ length: MAX_LEAD }, (_, i) => byLead[MAX_LEAD - i].st.majority[metric]) });
    res.ext.forEach(x => series.unshift({ name: x.col.code, color: x.col.color, values: Array.from({ length: MAX_LEAD }, (_, i) => byLead[MAX_LEAD - i].st[x.col.id][metric]) }));
    const xl = Array.from({ length: MAX_LEAD }, (_, i) => R.leadShort(MAX_LEAD - i));

    const pairCell = (a, b) => {
      if (a.id === b.id) return '<td class="pself">—</td>';
      const p = B.pairs[a.id + '|' + b.id]; const v = p[1] ? p[0] / p[1] : null;
      return `<td style="background:${v == null ? 'transparent' : `color-mix(in srgb, var(--acc) ${Math.round(Math.max(0, (v - 0.4) / 0.6) * 85)}%, transparent)`}">${v == null ? '–' : Math.round(v * 100) + '%'}</td>`;
    };

    const contList = B.contested.slice().reverse().slice(0, 15);
    out.innerHTML = `
      ${res.errs.length ? `<p class="note">חלק מהמודלים לא החזירו נתונים: ${R.esc(res.errs.join(' · '))}</p>` : ''}
      ${res.gaugeNote ? `<p class="muted small">${R.esc(res.gaugeNote)}</p>` : ''}
      ${B.audit}
      <div class="finding card">
        <p class="muted small">${R.esc(R.state.loc.name)} · <span dir="ltr" class="nw">${R.ddmm(res.start)}.${res.start.slice(0, 4)}–${R.ddmm(res.end)}.${res.end.slice(0, 4)}</span>${res.winterOnly ? ' · רק חודשי החורף (אוקטובר–אפריל)' : ''} · שעות ${R.range(res.from, res.to)} · סף ${thr} מ״מ · תחזית ${R.esc(R.leadLabel(lead))}</p>
        <h3>${winner ? (c.split < SMALL
          ? `מדגם קטן: ב-${c.split} ימי מחלוקת בלבד, ה${R.esc(winner.name)} (${R.esc(winner.code)}) צדק ב-${winner.s.contOK} מהם`
          : `כשהמודלים חלוקים, ה${R.esc(winner.name)} (${R.esc(winner.code)}) צדק ב-${Math.round(winner.s.cont * 100)}% מהמקרים`) : 'לא נמצאו מספיק ימי מחלוקת בתקופה הזו'}</h3>
        ${winner && c.split < SMALL ? `<p class="small">בפחות מ-${SMALL} ימי מחלוקת, יום או יומיים לכאן או לכאן משנים את הדירוג. לתמונה יציבה יותר בחרו תקופה ארוכה יותר, למשל ״כל החורפים מאז 2024״.</p>` : ''}
        ${caveat}
        <div class="kpis">
          <div><b>${c.used}</b><span>ימים נבדקו</span></div>
          <div><b>${c.obsWet}</b><span>ימי גשם בפועל</span></div>
          <div><b>${c.allDry}</b><span>כולם צפו יבש</span></div>
          <div><b>${c.allWet}</b><span>כולם צפו גשם</span></div>
          <div class="hl"><b>${c.split}</b><span>ימי מחלוקת</span></div>
        </div>
      </div>

      <div class="leads" role="tablist" aria-label="כמה זמן מראש">
        <span class="muted">תחזית שפורסמה:</span>
        ${Array.from({ length: MAX_LEAD + 1 }, (_, L) => `<button type="button" data-lead="${L}" class="chip${L === lead ? ' on' : ''}" aria-pressed="${L === lead}">${R.esc(R.leadLabel(L))}</button>`).join('')}
      </div>

      <div class="two">
        <section class="card">
          <h3 class="ch">כשהמודלים לא מסכימים — מי צודק?</h3>
          <p class="muted small">רק ימים שבהם לפחות מודל אחד צפה גשם ולפחות אחד צפה יבש (${c.split} ימים). ימים שכולם הסכימו לא עוזרים להבדיל בין המודלים.</p>
          <div class="bars">${board.map(r => `<div class="brow${r.maj ? ' maj' : ''}${r.ims ? ' imsb' : ''}"><span class="bl"><i class="sw" style="background:${r.color}"></i>${R.esc(r.name)} <small>${R.esc(r.code)}</small></span>${bar(r.s.cont, 1, r.color)}<span class="bv">${Math.round(r.s.cont * 100)}%<small>${r.s.contOK}/${r.s.contN}</small></span></div>`).join('') || '<p class="muted">אין מספיק ימים.</p>'}</div>
          ${imsNote(B)}
        </section>
        <section class="card">
          <h3 class="ch">כמה המודלים מסכימים, ומה קרה בפועל</h3>
          <p class="muted small">כמה מתוך ${M} המודלים צפו גשם, וכמה פעמים באמת ירד. ימים שבהם כל המודלים זמינים.${calOut.length === 1 ? ` מודל ${R.esc(calOut[0].he)} לא נכלל: אין לו תחזיות מוקדמות כל כך.` : calOut.length ? ` המודלים ${R.esc(calOut.map(m => m.he).join(', '))} לא נכללים: אין להם תחזיות מוקדמות כל כך.` : ''}</p>
          <div class="calib">${B.calib.map((x, k) => `<div class="crow"><span class="cl">${k}/${M}</span>
            <span class="cbar"><i class="w" style="width:${100 * x[0] / calibMax}%"></i><i class="d" style="width:${100 * (x[1] - x[0]) / calibMax}%"></i></span>
            <span class="cv">${x[1] ? `<b>${R.pct(x[0], x[1])}</b> ירד` : '–'} <small>מתוך ${x[1]}</small></span></div>`).join('')}</div>
          <div class="legend"><span><i style="background:var(--i2)"></i>ירד גשם</span><span><i style="background:var(--line2)"></i>יבש</span></div>
        </section>
      </div>

      <section class="card">
        <div class="row-between"><h3 class="ch">איך הדיוק משתנה ככל שמתקרבים לתאריך</h3>
          <select id="st-metric" aria-label="מדד">${Object.entries(METRICS).map(([k, v]) => `<option value="${k}"${k === metric ? ' selected' : ''}>${R.esc(v.he)}</option>`).join('')}</select></div>
        ${R.legend(series)}
        <div id="st-chart" class="chartbox"></div>
        <p class="muted small">משמאל: תחזית שפורסמה 7 ימים לפני. מימין: יום לפני. ${met.better === 'high' ? 'גבוה = טוב יותר.' : 'נמוך = טוב יותר.'}</p>
      </section>

      <section class="card">
        <h3 class="ch">כל המדדים · ${R.esc(R.leadLabel(lead))}</h3>
        <div class="scroll"><table class="mtable">
          <thead><tr><th>מודל</th><th>ציון**</th><th>צדק במחלוקת</th><th>דיוק*</th><th>CSI</th><th>זיהוי גשם</th><th>אזעקות שווא</th><th>הטיה</th><th>סטייה (מ״מ)</th></tr></thead>
          <tbody>${rows.map(r => { const s = r.s; const p = v => v == null ? '–' : Math.round(v * 100) + '%';
            return `<tr${r.maj ? ' class="maj"' : ''}><th><i class="sw" style="background:${r.color}"></i>${R.esc(r.name)} <small>${R.esc(r.code)}</small></th><td>${p(s.sc)}</td><td>${p(s.cont)}</td><td>${p(s.acc)}</td><td>${s.csi == null ? '–' : s.csi.toFixed(2)}</td><td>${p(s.pod)}</td><td>${p(s.far)}</td><td>${s.bias == null ? '–' : s.bias.toFixed(2)}</td><td>${s.mae == null ? '–' : s.mae.toFixed(1)}</td></tr>`; }).join('')}</tbody></table></div>
        <p class="muted small">* דיוק מחושב רק על ימים לא טריוויאליים (שבהם ירד גשם או שלפחות מודל אחד צפה גשם). הטיה &gt; 1: המודל צופה גשם יותר מדי פעמים; &lt; 1: מפספס.<br>** ציון ממוצע על אותם ימים, ${R.esc(R.SCORE_MODES[res.mode].he)}: ${R.esc(R.SCORE_MODES[res.mode].note)} את השיטה בוחרים בלשונית ״בדיעבד״.</p>
      </section>

      <section class="card">
        <h3 class="ch">מי מסכים עם מי</h3>
        <p class="muted small">אחוז הימים הלא טריוויאליים שבהם שני מודלים הגיעו לאותה מסקנה (גשם / יבש).</p>
        <div class="scroll"><table class="ptable"><thead><tr><th></th>${ms.map(m => `<th>${R.esc(m.code)}</th>`).join('')}</tr></thead>
          <tbody>${ms.map(a => `<tr><th>${R.esc(a.he)}</th>${ms.map(b => pairCell(a, b)).join('')}</tr>`).join('')}</tbody></table></div>
      </section>

      <section class="card">
        <h3 class="ch">ימי המחלוקת (${B.contested.length})</h3>
        <p class="muted small">לחצו על יום כדי לראות איך התחזית התפתחה לקראתו.</p>
        <div class="scroll"><table class="htable clist"><thead><tr><th>תאריך</th><th>בפועל</th>${res.ext.map(x => `<th class="imsx">${R.esc(x.col.code)}</th>`).join('')}${ms.map(m => `<th>${R.esc(m.code)}</th>`).join('')}</tr></thead>
        <tbody>${contList.map(x => { const tw = x.t >= thr; return `<tr data-day="${x.d}" tabindex="0"><th>${R.esc(R.dayLabel(x.d))}</th><td class="${R.iClass(x.t)} truthc">${R.fmtMM(x.t)}</td>${x.ext.map(v => `<td class="imsx ${v == null ? 'na' : (v >= thr) === tw ? 'good' : 'wrong'}">${R.fmtMM(v)}</td>`).join('')}${x.vals.map(v => `<td class="${v == null ? 'na' : (v >= thr) === tw ? 'good' : 'wrong'}">${R.fmtMM(v)}</td>`).join('')}</tr>`; }).join('')}</tbody></table></div>
        ${B.contested.length > 15 ? '<p class="muted small">מוצגים 15 הימים האחרונים.</p>' : ''}
        <div class="legend"><span><i style="background:var(--good)"></i>צדק</span><span><i style="background:var(--bad)"></i>טעה</span></div>
      </section>`;
    R.lineChart(R.$('#st-chart'), { x: xl, series, yMax: met.max, yFmt: met.max === 1 && metric !== 'csi' ? v => Math.round(v * 100) + '%' : v => +v.toFixed(2) });
    R.$$('#st-out tr[data-day]').forEach(tr => tr.addEventListener('keydown', e => { if (e.key === 'Enter') tr.click(); }));
  }
  S.rerender = () => { if (res) { const { args, errs } = res; res = compute(args); res.args = args; res.errs = errs; saveSkill(); render(); } };
})(window.R);
