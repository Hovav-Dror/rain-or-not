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
  R.localHour = ms => ({ date: DAY_FMT.format(ms), h: +HOUR_FMT.format(ms) % 24 });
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
  // Lower bounds in mm/h, shared by the colour scale and the forecast legend.
  R.rainSteps = [0, 0.05, 0.3, 1.5, 5];
  R.colorLevel = v => v == null ? null : R.rainSteps.reduce((level, min, i) => v >= min ? i : level, 0);
  R.iClass = v => v == null ? 'na' : 'i' + R.colorLevel(v);
  R.iLabel = v => v == null ? 'אין נתון' : ['יבש', 'טפטוף', 'גשם קל', 'גשם', 'גשם חזק'][R.colorLevel(v)];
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
  /* ---------- judging a forecast against what happened ----------
   * A window total alone hides timing: rain forecast for the morning that came in the evening looks right.
   * The default compares 3-hour blocks, each by its rain level (dry, drizzle, light, rain, heavy): the same
   * level counts 1, one level off counts half, more is wrong. Three hours forgive a model that is an hour late. */
  R.SCORE_MODES = {
    blocks: { he: 'לפי בלוקים של 3 שעות', note: 'החלון מחולק לבלוקים של 3 שעות. בכל בלוק משווים את רמת הגשם (יבש, טפטוף, קל, גשם, חזק): אותה רמה = נקודה, רמה אחת הפרש = חצי, יותר = אפס. הציון הוא ממוצע הבלוקים שבהם ירד גשם או נחזה גשם (בלוק יבש בשניהם לא נספר), כך שגשם שנחזה לבוקר וירד בערב נחשב טעות. הקדמה או איחור של עד שעה לא נחשבים טעות.' },
    hourly: { he: 'לפי כל שעה', note: 'משווים את רמת הגשם בכל שעה (יבש, טפטוף, קל, גשם, חזק): אותה רמה = נקודה, רמה אחת הפרש = חצי, יותר = אפס, בשעות שבהן ירד או נחזה גשם. הכי מחמיר: איחור של שעה כבר נחשב טעות.' },
    total: { he: 'לפי הסכום לחלון (אותו צבע)', note: 'משווים רק את הסכום לכל החלון, לפי הצבע שלו: אותו צבע = צדק, צבע אחד הפרש = חצי, יותר = טעה. לא בודק מתי ירד.' },
    thr: { he: 'גשם / יבש לפי הסף', note: 'השיטה הישנה: צדק אם הסכום לחלון בצד הנכון של הסף. לא בודק כמה ומתי ירד.' }
  };
  R.scoreMode = () => R.SCORE_MODES[R.settings.scoreMode] ? R.settings.scoreMode : 'blocks';
  /** Rain level of n hours with `total` mm: 0 dry (< 0.1 mm), then by mm per hour as the colours. */
  R.rainLevel = (total, n) => total == null ? null : total < 0.1 ? 0 : (r => r < 0.3 ? 1 : r < 1.5 ? 2 : r < 5 ? 3 : 4)(total / n);
  const credit = (a, b) => a == null || b == null ? null : a === b ? 1 : Math.abs(a - b) === 1 ? 0.5 : 0;
  /** Score of forecast f against actual a ({vals, total} each): {s: 0..1, n: units compared, ok: units right}, or null. */
  R.scoreFc = (f, a, mode = R.scoreMode(), thr = R.settings.threshold) => {
    if (!f || !a) return null;
    if (mode === 'thr' || mode === 'total') {
      if (f.total == null || a.total == null) return null;
      const s = mode === 'thr' ? ((f.total >= thr) === (a.total >= thr) ? 1 : 0) : credit(R.colorLevel(f.total), R.colorLevel(a.total));
      return { s, n: 1 };
    }
    const size = mode === 'hourly' ? 1 : 3, f0 = f.vals || [], av = a.vals || [];
    // Units dry in both are left out, so a mostly dry window doesn't lift a forecast that missed the rain;
    // a window dry in both scores 1.
    const blocks = fv => {
      let sum = 0, n = 0, dry = 0;
      for (let i = 0; i < av.length; i += size) {
        const len = Math.min(size, av.length - i);
        const lf = R.rainLevel(R.sumVals(fv.slice(i, i + len), true).total, len), la = R.rainLevel(R.sumVals(av.slice(i, i + len), true).total, len);
        if (lf === 0 && la === 0) { dry++; continue; }
        const c = credit(lf, la);
        if (c != null) { sum += c; n++; }
      }
      return n ? { s: sum / n, n } : dry ? { s: 1, n: dry } : null;
    };
    if (size === 1) return blocks(f0);
    // Blocks forgive a model that is up to an hour early or late: the forecast shifted by an hour either way
    // counts if it scores better (at the window's edge the hour shifted in is the forecast's own).
    const shift = d => f0.map((v, i) => i - d >= 0 && i - d < f0.length ? f0[i - d] : v);
    return [0, 1, -1].map(d => blocks(d ? shift(d) : f0)).reduce((b, x) => !b || (x && x.s > b.s) ? x : b, null);
  };
  /** ✓ from 75%, ≈ from 50%, ✗ below. */
  R.scoreMark = s => s == null ? null : s >= 0.75 ? 'ok' : s >= 0.5 ? 'part' : 'bad';
  R.MARK_SYM = { ok: '✓', part: '≈', bad: '✗' };

  /* ---------- weather icon ----------
   * One small picture per hour or day: the rain part comes from the chance and the typical amount (so it agrees
   * with the numbers beside it), the sky from cloud cover, the moon at night, a bolt when thunder is forecast. */
  R.wxKind = ({ p, mm, cloud, thunder }) => {
    if (thunder && p != null && p >= 30) return 'thunder';
    if (p != null && p >= 60) return mm >= 1.5 ? 'heavy' : mm >= 0.3 ? 'rain' : 'drizzle';
    if (p != null && p >= 30) return 'showers';
    return cloud == null ? (p == null ? null : 'clear') : cloud < 25 ? 'clear' : cloud < 70 ? 'partly' : 'cloudy';
  };
  R.WX_HE = { possible: 'כנראה יבש, גשם אפשרי', clear: 'בהיר', partly: 'מעונן חלקית', cloudy: 'מעונן', showers: 'ייתכן גשם', drizzle: 'טפטוף', rain: 'גשם', heavy: 'גשם חזק', thunder: 'סופת רעמים' };
  R.wxIcon = (o, size = 24) => {
    const k = o.possible ? 'possible' : R.wxKind(o); if (!k) return '';
    const night = !!o.night;
    const sun = night
      ? '<path d="M15.5 3.5a6.5 6.5 0 1 0 5 10.6A7.5 7.5 0 0 1 15.5 3.5z" fill="#cbd5e1"/>'
      : '<circle cx="12" cy="9" r="4.2" fill="#fbbf24"/><g stroke="#fbbf24" stroke-width="1.6" stroke-linecap="round"><path d="M12 1.6v2M12 14.4v2M4.6 9h-2M21.4 9h-2M6.8 3.8l1.4 1.4M15.8 12.8l1.4 1.4M6.8 14.2l1.4-1.4M15.8 5.2l1.4-1.4"/></g>';
    const sunSmall = night
      ? '<path d="M9 2.5a5 5 0 1 0 4 8.2A5.8 5.8 0 0 1 9 2.5z" fill="#cbd5e1"/>'
      : '<circle cx="8.5" cy="7" r="3.6" fill="#fbbf24"/><g stroke="#fbbf24" stroke-width="1.4" stroke-linecap="round"><path d="M8.5 1v1.6M2.5 7h1.6M4.3 2.8l1.1 1.1M12.7 2.8l-1.1 1.1"/></g>';
    const cloud = (fill, y = 0) => `<path transform="translate(0 ${y})" d="M7 19h10.5a4 4 0 0 0 .4-8 5.5 5.5 0 0 0-10.6 1.2A3.4 3.4 0 0 0 7 19z" fill="${fill}"/>`;
    const drops = n => [[9, 20.5], [13, 21.5], [17, 20.5]].slice(0, n).map(([x, y]) => `<path d="M${x} ${y}l-1 2.2" stroke="#60a5fa" stroke-width="1.8" stroke-linecap="round"/>`).join('');
    const body = {
      possible: cloud('#a4b4ca', -3) + '<path d="M12 16Q6.5 23 12 23Q17.5 23 12 16Z" fill="none" stroke="#bfeaff" stroke-width="1.5"/>',
      clear: sun,
      partly: sunSmall + cloud('#cbd5e1', 1),
      cloudy: cloud('#94a3b8', 1),
      showers: sunSmall + cloud('#94a3b8', -2) + drops(1),
      drizzle: cloud('#94a3b8', -2) + drops(1),
      rain: cloud('#7c8ba1', -2) + drops(2),
      heavy: cloud('#64748b', -2) + drops(3),
      thunder: cloud('#64748b', -2) + '<path d="M12.5 17l-2.5 4h2.4l-1.4 3.4 4-4.8h-2.4l1.4-2.6z" fill="#fbbf24"/>'
    }[k];
    return `<svg class="wx" viewBox="0 0 24 25" width="${size}" height="${size}" role="img" aria-label="${R.WX_HE[k]}"><title>${R.WX_HE[k]}</title>${body}</svg>`;
  };

  /** Open-Meteo model to fetch for a truth source (the IMS gauge source falls back to ERA5). */
  R.truthModel = id => id === 'ims_gauge' ? 'era5_seamless' : id;
  R.isWet = v => v != null && v >= R.settings.threshold;

  /* ---------- network ---------- */
  const mem = new Map(), contexts = new Map();
  /* Open-Meteo rate-limits bursts (HTTP 429), so cap parallel requests and retry transient failures. */
  const MAX_PARALLEL = 4, RETRIES = 3;
  let active = 0;
  const waiting = [];
  const slot = () => active < MAX_PARALLEL ? (active++, Promise.resolve()) : new Promise(r => waiting.push(r));
  const release = () => { const next = waiting.shift(); if (next) next(); else active--; };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function fetchOnce(url, options) {
    await slot();
    try {
      let res;
      try { res = await fetch(url, options); } catch (e) { return { retry: true, err: 'אין חיבור לשרת הנתונים' }; }
      let j = null;
      try { j = await res.json(); } catch (e) { /* ignore */ }
      if (res.ok && j && !j.error) return { j };
      const transient = res.status === 429 || res.status >= 500;
      const wait = +res.headers.get('Retry-After') || 0;
      const err = res.status === 429 ? 'שרת הנתונים עמוס כרגע, נסו לרענן בעוד דקה' : ((j && j.reason) || ('שגיאה ' + res.status));
      return { retry: transient, wait, err };
    } finally { release(); }
  }
  R.fetchJSON = async function (url, { ttl = 10 * 60e3, force = false, context = false, noStore = false } = {}) {
    const cache = context ? contexts : mem;
    const hit = cache.get(url);
    if (!force && hit && Date.now() - hit.t < ttl) return hit.p;
    const p = (async () => {
      for (let i = 0; ; i++) {
        const r = await fetchOnce(url, noStore ? { cache: 'no-store' } : undefined);
        if (r.j) return r.j;
        if (!r.retry || i >= RETRIES) throw new Error(r.err);
        await sleep(Math.min(10e3, r.wait * 1e3 || 1000 * 2 ** i) + Math.random() * 300);
      }
    })();
    // Keep recent place switches cheap without retaining UV series for every visited point.
    if (!hit && cache.size >= (context ? 4 : 64)) cache.delete(cache.keys().next().value);
    cache.set(url, { t: Date.now(), p });
    p.catch(() => { if (cache.get(url)?.p === p) cache.delete(url); });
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
  // Hourly verification is separate from both the window vote and ensemble probabilities.
  R.checks = {
    zone(loc) {
      if (!Number.isFinite(loc?.lat) || !Number.isFinite(loc?.lon) || loc.lat < 29.4 || loc.lat > 33.5 || loc.lon < 34.2 || loc.lon > 35.95) return null;
      return loc.lat >= 32.5 ? 'north' : loc.lat < 31.5 ? 'south' : 'center';
    },
    async load() {
      try {
        const j = await R.fetchJSON(IMS_BASE + 'model-skill.json', {ttl: 1800000});
        if (j?.threshold === .1 && j.models?.join() === R.CORE_MODELS.map(m => m.fc || m.id).join())
          return j.groups;
      } catch { /* optional data on the IMS host */ }
      return null;
    },
    // A mask identifies the individual votes in CORE_MODELS order. Never
    // substitute an equal-count pattern when a weighted fit was selected.
    estimate(g, width, threshold, mask) {
      if (!Number.isInteger(mask) || mask < 0 || mask >= 32) return null;
      const f = g?.fits?.[width+'-'+threshold];
      if (!f?.enabled || !['frequency','weighted'].includes(f.method) ||
          f.pct?.length !== 32 || !/^\d{4}-\d{2}-\d{2}$/.test(f.testTo)) return null;
      const age = R.daysBetween(f.testTo, R.todayStr()), p = f.pct[mask];
      if (!(age >= 1 && age <= 3 && Number.isInteger(p) && p >= 0 && p <= 100)) return null;
      return {p,method:f.method};
    },
    interval(groups, loc, w, threshold, rows, now = Date.now()) {
      const zone = R.checks.zone(loc), width = w.to-w.from;
      if (!zone || !groups || ![1,3,6,12,24].includes(width) || w.from % width ||
          rows.length !== 5 || !rows.every((r,i) => r.m?.id === R.CORE_MODELS[i].id &&
            !r.partial && Number.isFinite(r.total) && r.total >= 0)) return null;
      const start = R.localToUTC(w.date,w.from), end = R.localToUTC(w.date,w.to);
      if (!start || !end || end-start !== width*36e5 || start.getTime() <= now) return null;
      const ahead = (end.getTime()-now)/36e5 - (width-1)/2;
      const lead = [1,2,3,5].find(d => Math.abs(ahead-24*d) <= 3);
      if (!lead) return null;
      const mask = rows.reduce((m,r,i) => Math.round(r.total*1e5)/1e5 >= threshold ? m | (1<<i) : m,0);
      const estimate = R.checks.estimate(groups[zone+'-'+lead],width,threshold,mask);
      return estimate && {...estimate,lead,width};
    },
    hourly(groups, loc, date, hour, votes, now = Date.now(), mask = null) {
      const zone = R.checks.zone(loc), end = R.localToUTC(date,hour+1);
      if (!zone || !end || !groups) return null;
      const hours = (end.getTime() - now) / 36e5;
      const lead = [1,2,3,5].find(d => Math.abs(hours - d*24) <= 3);
      const g = lead && groups[zone+'-'+lead], pair = g?.votes?.[votes];
      if (!pair || !/^\d{4}-\d{2}-\d{2}$/.test(g.last)) return null;
      const age = R.daysBetween(g.last, R.todayStr());
      const [wet,n] = pair;
      if (!(age >= 1 && age <= 3 && n >= 100 && wet >= 0 && wet <= n && g.days >= 5)) return null;
      const fit = R.checks.estimate(g,1,.1,mask);
      // Legacy reports lack a holdout. Their frequencies are descriptive only.
      const adjusted = fit?.p ?? null;
      return {votes, n, lead, zone, observed:Math.round(100*wet/n), adjusted, method:fit?.method};
    }
  };
  R.ims = {
    /** Nearest IMS rain gauge within GAUGE_KM, with an hourly series in the site's convention, or null. */
    async gauge(loc, recent = false) {
      try {
        const st = await R.fetchJSON(IMS_BASE + 'stations.json', { ttl: 36e5 });
        const n = nearest(st.filter(s => !s.irregular && !s.norain), loc);
        if (!n || n.km > GAUGE_KM) return null;
        const file = kind => R.fetchJSON(IMS_BASE + kind + '/' + n.s.id + '.json', { ttl: 10 * 60e3 });
        const j = await (recent ? file('recent').catch(() => file('obs')) : file('obs'));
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
        return { place: n.s, km: n.km, issued: j.issued, earlier: j.earlier,
          ser: { rain: mk(j.rain), temp: mk(j.temp), chance: mk(j.chance) } };
      } catch (e) { return null; }
    }
  };

  /* IMS rain radar, the last hour of frames and our extrapolation an hour ahead (server/radar-collect.py). The grid
   * is the IMS image's: rows linear in Web Mercator, run-length coded levels, level k = at least levels[k-1] mm/h. */
  const merc = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
  R.radar = {
    /** now.json while it is fresh (newest frame at most 30 minutes old), else null. */
    async load(force = false) {
      try {
        const j = await R.fetchJSON(IMS_BASE + 'radar/now.json', { ttl: 4 * 60e3, force, noStore: true });
        if (!j || j.status !== 'ok' || !j.past || !j.past.length) return null;
        return Date.now() - R.radar.utc(j.time) > 30 * 6e4 ? null : j;
      } catch (e) { return null; }  // no radar on this host, or not collected yet
    },
    /** ms since 1970 of a local "YYYY-MM-DDTHH:MM" */
    utc: k => R.localToUTC(k.slice(0, 10), +k.slice(11, 13)).getTime() + (+k.slice(14, 16)) * 6e4,
    /** a frame's levels, one byte per cell (decoded once per frame) */
    cells(f) {
      if (f.u) return f.u;
      let n = 0; for (let i = 1; i < f.d.length; i += 2) n += f.d[i];
      const u = new Uint8Array(n);
      for (let i = 0, p = 0; i < f.d.length; i += 2) { u.fill(f.d[i], p, p + f.d[i + 1]); p += f.d[i + 1]; }
      return (f.u = u);
    },
    /** cell index of lat/lon, or -1 outside the radar's box */
    cell(g, lat, lon) {
      const y = Math.floor((merc(g.n) - merc(lat)) / (merc(g.n) - merc(g.s)) * g.ny), x = Math.floor((lon - g.w) / (g.e - g.w) * g.nx);
      return y < 0 || x < 0 || y >= g.ny || x >= g.nx ? -1 : y * g.nx + x;
    },
    /** a typical rain rate for a level (geometric middle of its range), mm/h */
    rate: (j, lv) => !lv ? 0 : lv >= j.levels.length ? j.levels[lv - 1] : Math.sqrt(j.levels[lv - 1] * j.levels[lv]),
    /** grid row and column of lat/lon (fractional, may fall outside) */
    rc(g, lat, lon) { return [(merc(g.n) - merc(lat)) / (merc(g.n) - merc(g.s)) * g.ny, (lon - g.w) / (g.e - g.w) * g.nx]; },
    /** cell size in km (rows and columns) at the grid's middle */
    km(g) { const lat = (g.n + g.s) / 2; return [(g.n - g.s) * 111.2 / g.ny, (g.e - g.w) * 111.2 * Math.cos(lat * Math.PI / 180) / g.nx]; },
    /** a frame's levels at the cells within rkm of lat/lon (at least the nearest cell), or [] outside the box */
    disc(j, f, lat, lon, rkm) {
      const g = j.grid, u = R.radar.cells(f), [ky, kx] = R.radar.km(g), [y, x] = R.radar.rc(g, lat, lon), out = [];
      const yc = Math.floor(y), xc = Math.floor(x), ry = Math.floor(rkm / ky), rx = Math.floor(rkm / kx);
      for (let b = yc - ry; b <= yc + ry; b++) for (let a = xc - rx; a <= xc + rx; a++) {
        if (b < 0 || a < 0 || b >= g.ny || a >= g.nx) continue;
        if (((b - yc) * ky) ** 2 + ((a - xc) * kx) ** 2 <= rkm * rkm) out.push(u[b * g.nx + a]);
      }
      return out;
    },
    /** the point value: the wettest of its cell and the four around it (about 2.5 km), so a shower passing just
     *  beside it still counts, mm/h (null outside the box) */
    point(j, f, lat, lon) {
      const g = j.grid, c = R.radar.cell(g, lat, lon); if (c < 0) return null;
      const x = c % g.nx, y = (c - x) / g.nx, u = R.radar.cells(f);
      const idx = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => [x + dx, y + dy])
        .filter(([a, b]) => a >= 0 && b >= 0 && a < g.nx && b < g.ny).map(([a, b]) => b * g.nx + a);
      return R.radar.rate(j, Math.max(...idx.map(i => u[i])));
    },
    /** km the forecast's position error grows to by `lead` minutes: the radius whose share of wet cells is the
     *  chance of rain at that lead (a first guess, to be tuned from the verification log, radar-collect.py report) */
    reach: (lead, spread = 1) => 2.5 + 0.15 * lead * (lead <= 60 ? spread : 1),
    /** Scale only the growing part of the position error. Give the recent half hour twice the
     * weight of the hour. With just two headings, halve the adjustment towards the baseline. */
    spread(j, loc) {
      if (!j.stability || !loc) return 1;
      const { rows, spacing } = j.stability, [y, x] = R.radar.rc(j.grid, loc.lat, loc.lon);
      const pair = rows[Math.round(y / spacing)]?.[Math.round(x / spacing)];
      if (!pair) return 1;
      const [recent, hour] = pair;
      const consistency = hour == null ? recent : (2 * recent + hour) / 3;
      // Keep the original radius as a floor even for perfectly aligned headings.
      const adjustment = Math.max(0, Math.min(0.5, (95 - consistency) * 0.03));
      return 1 + adjustment * (hour == null ? 0.5 : 1);
    },
    // Wind at the surface can flag timing uncertainty. It does not steer the rain.
    localWind(j, loc) {
      const issued = Date.parse(j.issued);
      if (!Number.isFinite(issued) || !Array.isArray(j.winds)) return null;
      const candidates = j.winds.filter(w => Number.isFinite(w.turn) && Number.isFinite(w.change) &&
        issued >= w.at * 1000 && issued - w.at * 1000 <= 60 * 60000);
      const recent = nearest(candidates.filter(w => issued - w.at*1000 <= 30*60000), loc);
      if (recent && recent.km <= GAUGE_KM) return recent.s;
      const n = nearest(candidates, loc);
      return n && n.km <= GAUGE_KM ? {...n.s, delayed:true} : null;
    },
    timing(rd) {
      const k = rd.skill, wind = rd.wind;
      const checked = lead => k && (k['n' + lead] ?? k.n) >= 6 && Number.isFinite(k[lead]) && Number.isFinite(k.useful);
      const variableWind = !!wind && (wind.turn >= 30 || wind.change >= 10 || wind.sigma >= 30);
      const windWarning = variableWind && (!wind.delayed || rd.spread > 1 || rd.speedChange >= 5);
      const changing = rd.trend != null && (rd.trend >= 1.5 || rd.trend <= 0.67);
      const scattered = rd.area > 0 && rd.area < 0.15;
      const weak = checked(30) && k[30] < k.useful;
      const cautious = weak || scattered || changing || rd.spread >= 1.2 || rd.speedChange >= 10 || windWarning;
      const steady = rd.consistency >= 95 && rd.speedChange != null && rd.speedChange < 10 &&
        rd.area >= .15 && rd.trend != null && checked(30) && checked(45) && k[45] >= k.useful;
      return { minutes: cautious ? 15 : steady ? 45 : 30, variableWind, windWarning, changing, scattered, weak };
    },
    // Same scan-relative interval for the live recommendation and nightly replay.
    gap(rd, age) {
      const dt = rd?.step, risk = rd?.chance;
      if (dt !== 5 || risk?.length !== 12 || !(age >= -1 && age <= 20) ||
          !risk.every(p => Number.isFinite(p) && p >= 0 && p <= 1) ||
          !Number.isFinite(rd.past?.at(-1))) return null;
      if (rd.j?.fc && (rd.j.fc.length !== 12 || rd.j.fc.some((f,i) =>
        !f?.t || R.radar.utc(f.t) !== R.radar.utc(rd.time) + (i+1)*300000))) return null;
      if (Math.max(...risk) < .05 && rd.past.at(-1) < .2) return null;
      const first = Math.max(0, Math.floor(age/dt));
      const wet = first === 0 ? rd.past.at(-1) >= .2 : risk[first-1] >= .25;
      const limit = R.radar.timing(rd).minutes === 15 ? 6 : 12;
      for (let i = first; i < limit;) {
        if (risk[i] >= .25) { i++; continue; }
        const start = i === first && !wet ? first : i+1;
        while (i < limit && risk[i] < .25) i++;
        const from = Math.max(age, start*dt);
        if (i*dt-from >= 15) return { from, to: i*dt, now: start === first };
      }
      return { from: null, to: null, limit: limit*dt };
    },
    /** the radar at one place: {time, step, j (now.json), past: [mm/h, ... newest], fc: [mm/h at +5 .. +60 min],
     *  chance: [share of wet cells within reach(lead), 0..1], area: share of wet cells within 25 km now,
     *  trend: wet cells of the rain coming here now / 30 minutes ago (null when too little), hind: what the forecast
     *  made 30 minutes ago said for now here (mm/h or null), motion, skill} or null */
    async at(loc, wetMin = 0.2, force = false) {
      const j = await R.radar.load(force); if (!j) return null;
      const { lat, lon } = loc, pt = f => R.radar.point(j, f, lat, lon);
      if (R.radar.cell(j.grid, lat, lon) < 0) return null;
      const wl = j.levels.findIndex(m => m >= wetMin) + 1;            // the first level that counts as wet
      const share = a => a.length ? a.filter(v => v >= wl).length / a.length : 0;
      const spread = R.radar.spread(j, loc);
      const fc = j.fc.map(pt), chance = j.fc.map((f, i) => {
        const lead = (i + 1) * j.step, pointRate = fc[i];
        const cells = R.radar.disc(j, f, lat, lon, R.radar.reach(lead, spread));
        const p = share(cells);
        // As tracks diverge, blend the point estimate with the mean rate on rainy tracks.
        // Dry tracks already count against probability, so don't count them again in intensity.
        if (spread > 1 && p > 0) {
          const wet = cells.filter(v => v >= wl);
          const mean = wet.reduce((sum, v) => sum + R.radar.rate(j, v), 0) / wet.length;
          const weight = (spread - 1) * lead / 60;
          fc[i] = pointRate >= wetMin ? pointRate + weight * (mean - pointRate) : mean;
        }
        return i < 2 && pointRate >= wetMin ? Math.max(p, 0.5) : p;         // wet at the point in the next 10 minutes: at least even odds
      });
      // the second hour (every 15 minutes): the typical rain of the wet cells within reach, and their share
      const fc2 = (j.fc2 || []).map(f => {
        const a = R.radar.disc(j, f, lat, lon, R.radar.reach(f.lead)), w = a.filter(v => v >= wl).sort((x, y) => x - y);
        return { lead: f.lead, t: f.t, chance: share(a), v: w.length ? R.radar.rate(j, w[w.length >> 1]) : 0 };
      });
      const now = j.past[j.past.length - 1], area = share(R.radar.disc(j, now, lat, lon, 25));
      // the rain heading here: around the point it comes from in 30 minutes, now and 30 minutes earlier
      let trend = null;
      const M = j.motion, back = (min, f) => {
        const d = M && M.kmh >= 5 ? M.kmh * min / 60 : 0, a = (M ? M.dir : 0) * Math.PI / 180;
        const dy = -d * Math.cos(a) / 111.2, dx = -d * Math.sin(a) / (111.2 * Math.cos(lat * Math.PI / 180));
        return R.radar.disc(j, f, lat + dy, lon + dx, 30).filter(v => v >= wl).length;
      };
      const old = j.time && j.past.length > 6 ? j.past.find(f => f.t && R.radar.utc(f.t) === R.radar.utc(j.time) - 30 * 60000) : null;
      if (old) { const a = back(30, now), b = back(60, old); if (Math.max(a, b) >= 15) trend = (a + 1) / (b + 1); }
      const hind = j.hind ? pt(j.hind) : null;
      const [y, x] = R.radar.rc(j.grid, lat, lon).map(v => Math.round(v / (j.stability?.spacing || 1)));
      const speedChange = j.stability?.speedChange?.[y]?.[x] ?? null;
      const consistency = j.stability?.rows?.[y]?.[x]?.[0] ?? null;
      const wind = R.radar.localWind(j, loc);
      return { time: j.time, step: j.step, j, wind, speedChange, consistency, past: j.past.map(pt), spread, fc, chance, fc2, area, trend, hind, motion: j.motion, skill: j.skill || null };
    },
    /** whether the second hour of the extrapolation is worth showing: the two-hour forecasts did well over the
     *  country in the last hour (at least 6 checks, FSS above the usual bar). The 60-minute score was a poor guide:
     *  in the verification log of 6-10.12.2026 the 90- and 120-minute forecasts lost to persistence whether or not
     *  it passed, and the 120-minute FSS never reached the bar, so this stays off until the radar earns it. */
    longOk: j => !!(j && j.fc2 && j.fc2.length && j.skill && (j.skill.n120 ?? j.skill.n) >= 6 && j.skill['120'] != null && j.skill['120'] >= j.skill.useful),
    /** local wall clock "YYYY-MM-DDTHH:MM" plus minutes -> {date, h, m} (DST shifts ignored) */
    plus(t, min) {
      const d = new Date(Date.UTC(+t.slice(0, 4), +t.slice(5, 7) - 1, +t.slice(8, 10), +t.slice(11, 13), +t.slice(14, 16)) + min * 6e4);
      return { date: d.toISOString().slice(0, 10), h: d.getUTCHours(), m: d.getUTCMinutes() };
    },
    /** the radar's rain at a place over the last hour: [mm/h, ... newest] (null outside the box) */
    history: (j, lat, lon) => R.radar.cell(j.grid, lat, lon) < 0 ? null : j.past.map(f => R.radar.point(j, f, lat, lon))
  };

  /* Google Weather (Maps Platform), collected on our server for a short list of places (server/google-collect.py),
   * since the API key must not reach the browser. Same hour convention as IMS: the value at h is the hour h..h+1. */
  const GOOGLE_KM = 5;
  const hourLookup = j => {
    const at = new Map(j.time.map((t, i) => [t, i]));
    return arr => ({ get: (date, h) => { const i = at.get(R.hourKey(h >= 24 ? R.addDays(date, 1) : date, h % 24)); return i == null || !arr || arr[i] == null ? null : arr[i]; } });
  };
  R.google = {
    /** The latest Google hourly forecast for the nearest collected place within GOOGLE_KM, or null. */
    async forecast(loc) {
      try {
        const idx = await R.fetchJSON(IMS_BASE + 'google/index.json', { ttl: 20 * 60e3 });
        const n = nearest(idx.places, loc);
        if (!n || n.km > GOOGLE_KM) return null;
        const j = await R.fetchJSON(IMS_BASE + 'google/' + n.s.id + '.json', { ttl: 20 * 60e3 });
        const mk = hourLookup(j);
        return { place: n.s, km: n.km, issued: j.issued, ser: { rain: mk(j.rain), chance: mk(j.chance), temp: mk(j.temp), feel: mk(j.feel), cond: mk(j.cond) } };
      } catch (e) { return null; }
    },
    /** As R.ims.leads: Google's forecast for each past day as it stood 0..7 days before (lead 0: the last run
     *  before the day started is lead 1, so 0 is the last run before each hour), or null. */
    async leads(loc) {
      try {
        const idx = await R.fetchJSON(IMS_BASE + 'google/index.json', { ttl: 20 * 60e3 });
        const n = nearest(idx.places, loc);
        if (!n || n.km > GOOGLE_KM) return null;
        const j = await R.fetchJSON(IMS_BASE + 'google/leads/' + n.s.id + '.json', { ttl: 30 * 60e3 });
        return { place: n.s, km: n.km, from: j.from, rain: (L, date, h) => { const d = j.leads[L] && j.leads[L][date]; return d && h < 24 ? d[h] : null; } };
      } catch (e) { return null; }
    }
  };
  /** Extra columns next to the models (IMS, Google): shown first, never counted in the models' vote. */
  R.IMS_COL = { id: 'ims', he: 'השמ״מ', code: 'IMS', color: '#e2e8f0', ext: true };
  R.GOOGLE_COL = { id: 'google', he: 'גוגל', code: 'Google', color: '#a3e635', ext: true };

  R.api = {
    forecast: (loc, model) => 'https://api.open-meteo.com/v1/forecast?' + q({ ...ll(loc), hourly: 'precipitation,temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m', wind_speed_unit: 'ms', models: model, forecast_days: 16 }),
    context: loc => 'https://api.open-meteo.com/v1/forecast?' + q({ ...ll(loc), hourly: 'temperature_2m,precipitation_probability,wind_speed_10m,wind_gusts_10m,cloud_cover,weather_code,is_day,uv_index', daily: 'uv_index_max', forecast_days: 16 }),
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
   *  members, previous runs, probability), UV (hourly mean) and wind gusts (hourly maximum) at the end of the hour they
   *  cover, so for those it reads the key h+1; instant values such as temperature are read at h. */
  R.HOUR_ENDING = v => /^(precipitation|wind_gusts|uv_index$)/.test(v);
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
  R.state = { loc: store.get('loc', null) };
  R.locKey = loc => loc.lat.toFixed(2) + ',' + loc.lon.toFixed(2);
  const listeners = [];
  R.onLoc = fn => listeners.push(fn);
  R.setLoc = (loc, force = false) => { R.state.loc = loc; store.set('loc', loc); listeners.forEach(fn => fn(loc, force)); };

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
