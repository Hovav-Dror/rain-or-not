/* Core helpers, model definitions, API access and shared state. */
window.R = window.R || {};
(function (R) {
  'use strict';

  R.TZ = 'Asia/Jerusalem';

  /* Deterministic models. `prev` = available in the Previous Runs API (used for hindcasts).
   * `fc` = the Open-Meteo model the forecast tab fetches instead of `id`. ECMWF's 0.25° open data is
   * 3-hourly, which Open-Meteo splits evenly over three hours; the 9 km HRES is hourly for the first
   * ~90 hours. Hindcast and stats keep `id`, whose Previous Runs archive goes back to 2024
   * (the 9 km one only to about October 2025). */
  R.CORE_MODELS = [
    { id: 'ecmwf_ifs025', fc: 'ecmwf_ifs', he: 'אירופי', code: 'ECMWF', color: '#60a5fa' },
    { id: 'gfs_seamless', he: 'אמריקאי', code: 'GFS', color: '#f87171' },
    { id: 'icon_seamless', he: 'גרמני', code: 'ICON', color: '#fbbf24' },
    { id: 'gem_seamless', he: 'קנדי', code: 'GEM', color: '#34d399' },
    { id: 'meteofrance_seamless', he: 'צרפתי', code: 'ARPEGE', color: '#c084fc' }
  ];
  R.EXTRA_MODELS = [
    { id: 'ukmo_seamless', he: 'בריטי', code: 'UKMO', color: '#f472b6' },
    { id: 'jma_seamless', he: 'יפני', code: 'JMA', color: '#fb923c' },
    { id: 'ecmwf_aifs025_single', he: 'אירופי AI', code: 'AIFS', color: '#22d3ee' }
  ];
  R.ENSEMBLES = [
    { id: 'ecmwf_ifs025', he: 'אירופי', code: 'ECMWF ENS' },
    { id: 'gfs025', he: 'אמריקאי', code: 'GEFS' },
    { id: 'icon_seamless', he: 'גרמני', code: 'ICON EPS' }
  ];
  R.TRUTH_SOURCES = [
    { id: 'ims_gauge', he: 'מד גשם של השמ״מ, ואם אין: ERA5', note: 'תחנת השירות המטאורולוגי הקרובה (עד 15 ק״מ). יש נתונים מספטמבר 2025; לפני כן, או בלי תחנה קרובה: ERA5 משולב' },
    { id: 'era5_seamless', he: 'ERA5 משולב', note: 'ניתוח חוזר של ECMWF, רזולוציה ~9–25 ק״מ, זמין בעיכוב של כ-5 ימים' },
    { id: 'era5', he: 'ERA5', note: 'ניתוח חוזר, רזולוציה ~25 ק״מ' },
    { id: 'era5_land', he: 'ERA5-Land', note: 'רזולוציה ~9 ק״מ' },
    { id: 'ecmwf_ifs', he: 'ECMWF IFS analysis', note: 'רזולוציה ~9 ק״מ, אך עלול להטות לטובת המודל האירופי' }
  ];

  /* ---------- settings ---------- */
  const store = {
    get(k, d) { try { const v = localStorage.getItem('rn:' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('rn:' + k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
  };
  R.store = store;
  R.settings = Object.assign({ threshold: 0.5, extra: [] }, store.get('settings', {}));
  R.saveSettings = () => store.set('settings', R.settings);
  R.activeModels = () => R.CORE_MODELS.concat(R.EXTRA_MODELS.filter(m => R.settings.extra.includes(m.id)));
  R.modelById = id => R.CORE_MODELS.concat(R.EXTRA_MODELS).find(m => m.id === id);

  /* ---------- dates (all in Israel local time) ---------- */
  // Formatters are built once: creating one costs far more than using it, and some are used per hour of data.
  const DAY_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: R.TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
  const HOUR_FMT = new Intl.DateTimeFormat('en-GB', { timeZone: R.TZ, hour: '2-digit', hour12: false });
  const TIME_FMT = new Intl.DateTimeFormat('he-IL', { timeZone: R.TZ, hour: '2-digit', minute: '2-digit', hour12: false });
  const PARTS_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: R.TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
  R.todayStr = () => DAY_FMT.format(new Date());
  R.nowHour = () => +HOUR_FMT.format(new Date()) % 24;
  R.nowTime = () => TIME_FMT.format(new Date());
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  R.addDays = (s, n) => new Date(parse(s) + n * 864e5).toISOString().slice(0, 10);
  R.daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
  R.dateRange = (a, b) => { const out = []; for (let s = a; s <= b; s = R.addDays(s, 1)) out.push(s); return out; };
  R.weekday = s => new Date(parse(s)).getUTCDay();
  const WD = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
  R.ddmm = s => s.slice(8, 10) + '.' + s.slice(5, 7);
  R.dayLabel = s => {
    const diff = R.daysBetween(R.todayStr(), s);
    const rel = { 0: 'היום', 1: 'מחר', '-1': 'אתמול' }[diff];
    return (rel || 'יום ' + WD[R.weekday(s)]) + ' · ' + R.ddmm(s);
  };
  R.fullDate = s => 'יום ' + WD[R.weekday(s)] + ' · ' + R.ddmm(s) + '.' + s.slice(0, 4);
  R.hh = h => (h === 24 ? '24' : String(h % 24).padStart(2, '0')) + ':00';
  R.range = (a, b) => `<span dir="ltr" class="nw">${R.hh(a)}–${R.hh(b)}</span>`;
  R.hourKey = (date, h) => date + 'T' + String(h).padStart(2, '0') + ':00';
  R.leadLabel = L => ['ביום עצמו', 'יום לפני', 'יומיים לפני'][L] || L + ' ימים לפני';
  R.leadShort = L => L === 0 ? 'יום 0' : '−' + L;

  /* ---------- formatting ---------- */
  R.esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  R.fmtMM = v => v == null || isNaN(v) ? '–' : v < 0.05 ? '0' : v < 10 ? v.toFixed(1) : v.toFixed(0);
  R.fmtT = v => v == null || isNaN(v) ? '–' : Math.round(v) + '°';
  R.mean = a => { const v = a.filter(x => x != null); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
  R.median = a => { const v = a.filter(x => x != null).sort((x, y) => x - y); if (!v.length) return null; const k = v.length >> 1; return v.length % 2 ? v[k] : (v[k - 1] + v[k]) / 2; };
  R.pct = (a, b) => b ? Math.round(100 * a / b) + '%' : '–';
  R.iClass = v => v == null ? 'na' : v < 0.05 ? 'i0' : v < 0.3 ? 'i1' : v < 1.5 ? 'i2' : v < 5 ? 'i3' : 'i4';
  R.iLabel = v => v == null ? 'אין נתון' : v < 0.05 ? 'יבש' : v < 0.3 ? 'טפטוף' : v < 1.5 ? 'גשם קל' : v < 5 ? 'גשם' : 'גשם חזק';
  /** Hourly table cell: the mm number with the intensity word under it, so the colour needs no legend. */
  R.iCell = v => `${R.fmtMM(v)}${v != null && v >= 0.05 ? `<small class="iw">${R.iLabel(v)}</small>` : ''}`;
  /** How the rain spreads over a window: n hours with rain (any amount shown as more than 0) out of `of` hours
   *  with data, and the average over those rainy hours only. An average over all hours would hide that 10 mm in
   *  one hour is a downpour while 10 mm over ten hours is a steady light rain. */
  R.rainHours = vals => {
    const v = vals.filter(x => x != null), wet = v.filter(x => x >= 0.05);
    return { n: wet.length, of: v.length, avg: wet.length ? wet.reduce((s, x) => s + x, 0) / wet.length : null };
  };
  /** Spread text, e.g. "ב-3 מתוך 10 שעות · 2.4 מ״מ לשעה" (compact for the narrow model cards: "3/10 שעות<br>2.4 לשעה"),
   *  or '' for one hour or no rain. */
  R.spreadText = (vals, compact) => {
    const s = R.rainHours(vals);
    if (vals.length < 2 || !s.n) return '';
    return compact
      ? (s.n === s.of ? 'בכל השעות' : `${s.n}/${s.of} שעות`) + `<br>${R.fmtMM(s.avg)} לשעה`
      : (s.n === s.of ? 'בכל השעות' : `ב-${s.n} מתוך ${s.of} שעות`) + ` · ${R.fmtMM(s.avg)} מ״מ לשעה`;
  };
  /** Open-Meteo model to fetch for a truth source (the IMS gauge source falls back to ERA5). */
  R.truthModel = id => id === 'ims_gauge' ? 'era5_seamless' : id;
  R.isWet = v => v != null && v >= R.settings.threshold;

  /* ---------- network ---------- */
  const mem = new Map();
  /* Open-Meteo rate-limits bursts (HTTP 429), so cap parallel requests and retry transient failures. */
  const MAX_PARALLEL = 4, RETRIES = 3;
  let active = 0;
  const waiting = [];
  const slot = () => active < MAX_PARALLEL ? (active++, Promise.resolve()) : new Promise(r => waiting.push(r));
  const release = () => { const next = waiting.shift(); if (next) next(); else active--; };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function fetchOnce(url) {
    await slot();
    try {
      let res;
      try { res = await fetch(url); } catch (e) { return { retry: true, err: 'אין חיבור לשרת הנתונים' }; }
      let j = null;
      try { j = await res.json(); } catch (e) { /* ignore */ }
      if (res.ok && j && !j.error) return { j };
      const transient = res.status === 429 || res.status >= 500;
      const wait = +res.headers.get('Retry-After') || 0;
      const err = res.status === 429 ? 'שרת הנתונים עמוס כרגע, נסו לרענן בעוד דקה' : ((j && j.reason) || ('שגיאה ' + res.status));
      return { retry: transient, wait, err };
    } finally { release(); }
  }
  R.fetchJSON = async function (url, { ttl = 10 * 60e3, force = false } = {}) {
    const hit = mem.get(url);
    if (!force && hit && Date.now() - hit.t < ttl) return hit.p;
    const p = (async () => {
      for (let i = 0; ; i++) {
        const r = await fetchOnce(url);
        if (r.j) return r.j;
        if (!r.retry || i >= RETRIES) throw new Error(r.err);
        await sleep(Math.min(10e3, r.wait * 1e3 || 1000 * 2 ** i) + Math.random() * 300);
      }
    })();
    mem.set(url, { t: Date.now(), p });
    p.catch(() => mem.delete(url));
    return p;
  };
  const q = o => Object.entries(o).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
  const ll = loc => ({ latitude: loc.lat.toFixed(4), longitude: loc.lon.toFixed(4), timezone: R.TZ });
  /* ---------- Israel Meteorological Service (collected on our server; see server/ims-collect.py) ---------- */
  const IMS_BASE = 'ims/', GAUGE_KM = 15;  // the gauge nearest a town is often 10–15 km away (Ramat HaSharon: Tel Aviv coast, 12 km)
  R.distKm = (a, b) => {
    const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(x));
  };
  const nearest = (list, loc) => list.map(s => ({ s, km: R.distKm(loc, s) })).sort((a, b) => a.km - b.km)[0];
  /** UTC "YYYY-MM-DDTHH" of the hour that ends at local hour h of date (Open-Meteo's convention for precipitation). */
  const utcHourEnding = (date, h) => {
    const [y, m, d] = date.split('-').map(Number);
    for (const off of [2, 3]) {
      const t = new Date(Date.UTC(y, m - 1, d, h - off - 1));
      const end = new Date(t.getTime() + 36e5);
      const p = PARTS_FMT.formatToParts(end);
      const g = k => p.find(x => x.type === k).value;
      if (`${g('year')}-${g('month')}-${g('day')}` === R.addDays(date, Math.floor(h / 24)) && +g('hour') === h % 24) return t.toISOString().slice(0, 13);
    }
    return null;
  };
  /** UTC Date of local wall-clock hour h on date (Asia/Jerusalem). */
  R.localToUTC = (date, h) => { const k = utcHourEnding(date, h); return k ? new Date(Date.parse(k + ':00:00Z') + 36e5) : null; };
  R.ims = {
    /** Nearest IMS rain gauge within GAUGE_KM, with an hourly series in the site's convention, or null. */
    async gauge(loc) {
      try {
        const st = await R.fetchJSON(IMS_BASE + 'stations.json', { ttl: 36e5 });
        const n = nearest(st.filter(s => !s.irregular && !s.norain), loc);
        if (!n || n.km > GAUGE_KM) return null;
        const j = await R.fetchJSON(IMS_BASE + 'obs/' + n.s.id + '.json', { ttl: 10 * 60e3 });
        const t0 = Date.parse(j.start + ':00:00Z');
        // Rain is the hour's total, so the hour h..h+1 is the one ending at h+1; temperature is read at h.
        // Values below min are IMS error codes (-9999) kept by older collector runs. Rain can't be negative,
        // but temperatures below zero are real, so only the error code is dropped there.
        const mk = (arr, end, min) => ({ get: (date, h) => {
          const k = arr && utcHourEnding(date, h + end); if (!k) return null;
          const v = arr[Math.round((Date.parse(k + ':00:00Z') - t0) / 36e5)];
          return v == null || v < min ? null : v;
        } });
        // The latest 10-minute reading (collector: now_values), only while it is fresh.
        const now = j.now && j.now.at && Date.now() - R.localToUTC(j.now.at.slice(0, 10), +j.now.at.slice(11, 13)).getTime() - (+j.now.at.slice(14, 16)) * 6e4 < 75 * 6e4 ? j.now : null;
        return { st: n.s, km: n.km, now, ser: mk(j.rain, 1, 0), tser: mk(j.temp, 0, -90), fser: mk(j.feel, 0, -90) };
      } catch (e) { return null; }  // no IMS data on this host (e.g. GitHub Pages) or not collected yet
    },
    /** IMS warnings for the warning region of the nearest IMS town within 15 km: [{color, type, he, from, to}]
     *  with local "YYYY-MM-DD HH:MM" times, or null when there is no IMS data on this host. */
    async warnings(loc) {
      try {
        const [idx, wj] = await Promise.all([R.fetchJSON(IMS_BASE + 'fc/index.json', { ttl: 30 * 60e3 }),
          R.fetchJSON(IMS_BASE + 'warn.json', { ttl: 10 * 60e3 })]);
        const n = nearest(idx.places, loc);
        const rid = n && n.km <= 15 ? wj.rid[n.s.lid] : null;
        return rid == null ? [] : wj.warnings.filter(w => w.regions.includes(rid));
      } catch (e) { return null; }
    },
    /** The IMS forecast for each past day as it stood 1..7 days before (server: ims-collect.py leads), for the
     *  nearest IMS town within 15 km: {place, km, from, rain(L, date, h)} or null. */
    async leads(loc) {
      try {
        const idx = await R.fetchJSON(IMS_BASE + 'fc/index.json', { ttl: 30 * 60e3 });
        const n = nearest(idx.places, loc);
        if (!n || n.km > 15) return null;
        const j = await R.fetchJSON(IMS_BASE + 'fc/leads/' + n.s.lid + '.json', { ttl: 30 * 60e3 });
        return { place: n.s, km: n.km, from: j.from, rain: (L, date, h) => { const d = j.leads[L] && j.leads[L][date]; return d && h < 24 ? d[h] : null; } };
      } catch (e) { return null; }
    },
    /** IMS forecast for the nearest IMS town within 15 km: {place, km, issued, ser: {rain, temp, chance}} or null. */
    async forecast(loc) {
      try {
        const idx = await R.fetchJSON(IMS_BASE + 'fc/index.json', { ttl: 30 * 60e3 });
        const n = nearest(idx.places, loc);
        if (!n || n.km > 15) return null;
        const j = await R.fetchJSON(IMS_BASE + 'fc/' + n.s.lid + '.json', { ttl: 30 * 60e3 });
        const at = new Map(j.time.map((t, i) => [t, i]));
        const mk = arr => ({ get: (date, h) => { const i = at.get(R.hourKey(h >= 24 ? R.addDays(date, 1) : date, h % 24)); return i == null || !arr ? null : arr[i]; } });
        return { place: n.s, km: n.km, issued: j.issued, ser: { rain: mk(j.rain), temp: mk(j.temp), chance: mk(j.chance) } };
      } catch (e) { return null; }
    }
  };

  R.api = {
    forecast: (loc, model) => 'https://api.open-meteo.com/v1/forecast?' + q({ ...ll(loc), hourly: 'precipitation,temperature_2m,apparent_temperature', models: model, forecast_days: 16 }),
    context: loc => 'https://api.open-meteo.com/v1/forecast?' + q({ ...ll(loc), hourly: 'temperature_2m,precipitation_probability,wind_gusts_10m', forecast_days: 16 }),
    ensemble: (loc, model) => 'https://ensemble-api.open-meteo.com/v1/ensemble?' + q({ ...ll(loc), hourly: 'precipitation', models: model, forecast_days: 16 }),
    previous: (loc, model, start, end, maxLead, vars = ['precipitation']) => 'https://previous-runs-api.open-meteo.com/v1/forecast?' + q({
      ...ll(loc), models: model, start_date: start, end_date: end,
      hourly: vars.flatMap(v => [v].concat(Array.from({ length: maxLead }, (_, i) => v + '_previous_day' + (i + 1)))).join(',')
    }),
    /** One past model run (Open-Meteo keeps them from about early 2026). run: UTC "YYYY-MM-DDTHH:00". */
    single: (loc, model, run, hours, vars) => 'https://single-runs-api.open-meteo.com/v1/forecast?' + q({ ...ll(loc), hourly: vars.join(','), models: model, run, forecast_hours: hours }),
    archive: (loc, start, end, model, vars = ['precipitation']) => 'https://archive-api.open-meteo.com/v1/archive?' + q({ ...ll(loc), hourly: vars.join(','), models: model, start_date: start, end_date: end }),
    geocode: name => 'https://geocoding-api.open-meteo.com/v1/search?' + q({ name, count: 10, language: 'he', countryCode: 'IL', format: 'json' })
  };

  /* ---------- response parsing ---------- */
  /** Returns a lookup {get(date,h)} for one hourly variable. Handles both plain and model-suffixed keys.
   *  get(date, h) is always about the hour h..h+1. Open-Meteo stamps precipitation (amounts, ensemble
   *  members, previous runs, probability) and wind gusts (the hour's maximum) at the end of the hour they
   *  cover, so for those it reads the key h+1; instant values such as temperature are read at h. */
  R.HOUR_ENDING = v => /^(precipitation|wind_gusts)/.test(v);
  R.series = function (json, v, model) {
    if (!json || !json.hourly) return null;
    const H = json.hourly;
    const arr = H[v + '_' + model] || H[v];
    if (!arr) return null;
    if (!json._idx) { json._idx = new Map(); H.time.forEach((t, i) => json._idx.set(t, i)); }
    const idx = json._idx;
    const end = R.HOUR_ENDING(v) ? 1 : 0;
    return {
      get: (date, h) => {
        h += end;
        const d = h >= 24 ? R.addDays(date, Math.floor(h / 24)) : date;
        const i = idx.get(R.hourKey(d, h % 24));
        return i == null || arr[i] == null ? null : +arr[i];
      }
    };
  };
  /** Values for hours [from, to) on date. */
  R.windowVals = (ser, date, from, to) => {
    const out = [];
    for (let h = from; h < to; h++) out.push(ser ? ser.get(date, h) : null);
    return out;
  };
  /** Sum; `strict` returns null if any hour is missing. */
  R.sumVals = (vals, strict) => {
    let t = 0, n = 0;
    for (const v of vals) if (v != null) { t += v; n++; }
    if (n === 0 || (strict && n < vals.length)) return { total: null, n, partial: n < vals.length };
    return { total: t, n, partial: n < vals.length };
  };
  R.allSettled = async (entries) => {
    const res = await Promise.allSettled(entries.map(([, p]) => p));
    const out = {};
    entries.forEach(([k], i) => { out[k] = res[i].status === 'fulfilled' ? res[i].value : { _error: res[i].reason && res[i].reason.message }; });
    return out;
  };

  /* ---------- shared state ---------- */
  R.state = { loc: store.get('loc', null) || { name: 'רמת השרון', region: 'מרכז', lat: 32.1461, lon: 34.8394 } };
  R.locKey = loc => loc.lat.toFixed(2) + ',' + loc.lon.toFixed(2);
  const listeners = [];
  R.onLoc = fn => listeners.push(fn);
  R.setLoc = loc => { R.state.loc = loc; store.set('loc', loc); listeners.forEach(fn => fn(loc)); };

  /* ---------- small UI helpers ---------- */
  R.$ = (s, el = document) => el.querySelector(s);
  R.$$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  R.loading = msg => `<div class="state"><span class="spin"></span>${R.esc(msg || 'טוען נתונים…')}</div>`;
  R.errorBox = msg => `<div class="state err">${R.esc(msg)}</div>`;
  R.modelHead = m => `<span class="mh"><b>${R.esc(m.he)}</b><small>${R.esc(m.code)}</small></span>`;
  R.toast = msg => {
    let t = R.$('#toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('on');
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 2200);
  };
  R.hourOptions = (from, to, sel) => {
    let s = '';
    for (let h = from; h <= to; h++) s += `<option value="${h}"${h === sel ? ' selected' : ''}>${R.hh(h)}</option>`;
    return s;
  };
})(window.R);
