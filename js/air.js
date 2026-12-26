/* Regional air forecast for the current location. Keep it independent of weather loading. */
(function (R) {
  'use strict';

  const pollutants = {
    pm2_5: 'חלקיקים עדינים (PM2.5)', pm10: 'חלקיקים (PM10)', ozone: 'אוזון',
    nitrogen_dioxide: 'חנקן דו־חמצני', sulphur_dioxide: 'גופרית דו־חמצנית',
    carbon_monoxide: 'פחמן חד־חמצני'
  };
  const fields = Object.keys(pollutants).map(k => 'us_aqi_' + k);
  const levels = [
    [50, 'good', 'טובה'], [100, 'moderate', 'בינונית'],
    [150, 'sensitive', 'לא בריאה לקבוצות רגישות'], [200, 'poor', 'לא בריאה'],
    [300, 'very-poor', 'לא בריאה מאוד'], [Infinity, 'hazard', 'מסוכנת']
  ];

  function outlook(hourly, date, hour) {
    const read = (field, i) => {
      const v = hourly?.[field]?.[i];
      return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
    };
    const at = h => hourly?.time?.indexOf(R.hourKey(R.addDays(date, Math.floor(h / 24)), h % 24));
    const index = at(hour);
    const value = read('us_aqi', index);
    if (value == null) return null;
    const [, color, grade] = levels.find(([max]) => value <= max);
    const leaders = fields.filter(f => value > 0 && read(f, index) === value)
      .map(f => pollutants[f.slice('us_aqi_'.length)]);
    const next = [3, 6, 9, 12].map(offset => {
      const h = hour + offset;
      return { label: (h >= 24 ? 'מחר ' : '') + R.hh(h % 24), value: read('us_aqi', at(h)) };
    });
    return { value, color, grade, leaders, next };
  }

  // One location in memory only. Discard old requests even if the browser finishes them late.
  let entry, refresh;
  async function request(loc, signal) {
    const q = new URLSearchParams({
      latitude: loc.lat.toFixed(2), longitude: loc.lon.toFixed(2), timezone: R.TZ,
      hourly: ['us_aqi', ...fields].join(','), forecast_days: 2
    });
    const res = await fetch('https://air-quality-api.open-meteo.com/v1/air-quality?' + q,
      { signal, cache: 'no-store', credentials: 'omit' });
    if (!res.ok) return null;
    const j = await res.json();
    return Array.isArray(j?.hourly?.time) ? j.hourly : null;
  }

  function get(loc, force) {
    const key = R.locKey(loc);
    if (!force && entry?.key === key && Date.now() < entry.until) return entry.promise;
    entry?.controller.abort();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 9000);
    const item = { key, controller, until: Date.now() + 10 * 60e3 };
    item.promise = request(loc, controller.signal).catch(() => null).then(hourly => {
      clearTimeout(timeout);
      if (!hourly) item.until = Date.now() + 60000;
      return hourly;
    });
    entry = item;
    return item.promise;
  }

  function paint(el, info, hour) {
    el.querySelector('summary').setAttribute('aria-label', info
      ? `תחזית איכות אוויר אזורית ${info.value}, ${info.grade}` : 'תחזית איכות אוויר אזורית לא זמינה');
    const badge = el.querySelector('.air-value');
    badge.className = 'air-value' + (info ? ' air-' + info.color : '');
    badge.textContent = info ? info.value : '—';
    const body = el.querySelector('.air-data');
    if (!info) {
      body.innerHTML = 'תחזית איכות האוויר האזורית אינה זמינה כרגע. <button type="button" class="btn ghost sm">ניסיון נוסף</button>';
      body.querySelector('button').onclick = () => update(el, true);
      return;
    }
    const { value, grade, leaders, next } = info;
    const later = next.filter(x => x.value != null);
    const best = later.reduce((a, b) => !a || b.value < a.value ? b : a, null);
    const worst = later.reduce((a, b) => !a || b.value > a.value ? b : a, null);
    const trend = best && value - best.value >= 5
      ? `התחזית הטובה ביותר בשעות המוצגות · ${best.label}`
      : worst && worst.value - value >= 5 ? `המדד צפוי לעלות ל־${worst.value} · ${worst.label}` : '';
    body.innerHTML = `<div><b>איכות אוויר ${grade}</b> · ${R.hh(hour)} · <bdi dir="ltr">US AQI ${value}</bdi></div>` +
      (leaders.length ? `<div>${leaders.length === 1 ? 'מזהם מוביל' : 'מזהמים מובילים'} · ${leaders.join(' ו')}</div>` : '') +
      (later.length ? `<div class="air-next">${next.map(x =>
        `<span><span class="muted">${x.label}</span><b>${x.value ?? '—'}</b></span>`).join('')}</div>` : '') +
      (trend ? `<div>${trend}</div>` : '');
  }

  async function update(el, force) {
    if (!el.isConnected || R.locating || R.currentTab !== 'forecast') return;
    const loc = R.state.loc;
    const pending = get(loc, force);
    const hourly = await pending;
    if (!el.isConnected || pending !== entry.promise || loc !== R.state.loc || R.locating) return;
    const hour = R.nowHour();
    paint(el, outlook(hourly, R.todayStr(), hour), hour);
    clearTimeout(refresh);
    refresh = setTimeout(() => {
      if (document.visibilityState === 'visible') update(el, false);
    }, 10 * 60e3);
  }

  const mount = force => {
    clearTimeout(refresh);
    const el = R.$('#fc-out .air-info');
    if (el) refresh = setTimeout(() => update(el, force), 50);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') mount(false);
  });
  R.air = { mount, outlook };
  // The optional script can finish loading after the first forecast has rendered.
  if (R.currentTab === 'forecast') mount(false);
})(window.R);
