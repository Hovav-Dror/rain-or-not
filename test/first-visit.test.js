// Exercise the app's actual startup, place picker and forecast with no device or network.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const flush = () => new Promise(resolve => setImmediate(resolve));
const haifa = { name: 'חיפה', lat: 32.79, lon: 34.99 };
const fix = request => request.ok({
  timestamp: Date.parse('2026-12-28T11:25:00Z'), coords: { latitude: 31.8928, longitude: 34.8113 }
});

function visit({ search = '', saved = {}, standalone = false, gps = true, start = '11:25:00' } = {}) {
  const events = {}, nodes = {}, requests = [], scans = [], models = [];
  const node = id => nodes[id] ||= {
    addEventListener(k, fn) {
      const previous = this[k];
      this[k] = e => { previous?.(e); fn(e); };
    },
    setAttribute() {}, focus() {},
    querySelectorAll: () => [], querySelector: () => null,
    classList: { toggle(k, on) { this[k] = on; }, remove(k) { this[k] = false; } }
  };
  const capture = (k, fn) => { events[k] = fn; };
  const win = { addEventListener: capture, matchMedia: q => ({ matches: q.includes('max-width') }), scrollTo() {} };
  const navigator = { standalone };
  if (gps) navigator.geolocation = { getCurrentPosition(ok, fail) { requests.push({ ok, fail }); } };
  let now = Date.parse('2026-12-28T' + start + 'Z');
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const context = vm.createContext({
    window: win, navigator, location: { search }, URLSearchParams, Date: Clock,
    document: { addEventListener: capture, visibilityState: 'visible', body: node('body'), querySelector: () => null },
    history: { replaceState(_, __, url) { win.url = url; } },
    localStorage: {
      getItem(k) { return JSON.stringify(saved[k.slice(3)]); },
      setItem(k, v) { saved[k.slice(3)] = JSON.parse(v); }
    },
    setInterval(fn, ms) { events.tick = () => { now += ms; return fn(); }; },
    setTimeout() {}, clearTimeout() {},
    fetch: async (url, opts) => {
      if (url === 'ims/radar/now.json') {
        scans.push(opts);
        return { ok: true, json: async () => win.scan || { status: 'off' } };
      }
      models.push(new URL(url).searchParams.get('latitude'));
      const time = Array.from({ length: 49 }, (_, i) => new Date(Date.UTC(2026, 11, 28, i)).toISOString().slice(0, 16));
      const hourly = { time, precipitation: time.map(() => 1) };
      if (win.withEnsemble && url.includes('ensemble')) {
        for (let i = 1; i < 25; i++) hourly['precipitation_member' + i] = hourly.precipitation;
      }
      return { ok: true, json: async () => ({ hourly }) };
    }
  });
  for (const file of ['core', 'places', 'forecast', 'app']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/' + file + '.js'), 'utf8'), context, { filename: file });
  }
  const R = win.R;
  R.$ = node;
  R.$$ = () => [];
  R.todayStr = () => '2026-12-28';
  R.ims.gauge = R.ims.forecast = R.ims.warnings = R.google.forecast = async () => null;
  R.backtest = R.stats = R.map = R.historyView = { init() {}, show() {} };
  R.watch = { init() {}, seen() {}, has: () => false, level: () => 4 };
  events.DOMContentLoaded();
  return { R, win, saved, requests, scans, models, events, out: node('#fc-out') };
}

function scan(time) {
  const frame = { d: [2, 100] };
  return { status: 'ok', time: '2026-12-28T' + time, step: 5,
    grid: { n: 33, s: 31, w: 34, e: 36, nx: 10, ny: 10 },
    levels: [.2, 1], past: Array(7).fill(frame), fc: Array.from({ length: 12 }, (_, i) => ({
      ...frame, t: new Date(Date.parse('2026-12-28T' + time + 'Z') + (i + 1) * 300000).toISOString().slice(0, 16)
    })) };
}

(async () => {
  for (const standalone of [false, true]) {
    const { R, requests, scans, models, events, out, win } = visit({ standalone });
    assert.equal(R.state.loc, null);
    assert.equal(R.$('#loc-card').classList.collapsed, false);
    assert.equal(R.$('#tab-forecast').hidden, true);
    assert.equal(requests.length, 1);
    assert.doesNotMatch(win.url, /lat=|lon=/);
    assert.equal(models.length + scans.length, 0);
    fix(requests[0]);
    await flush();
    assert.match(R.state.loc.region, /רחובות/);
    assert.equal(R.state.loc.live, true);
    assert.equal(R.$('#tab-forecast').hidden, false);
    assert.ok(models.length && models.every(lat => lat === '31.8900'));
    assert.match(out.innerHTML, /data-retry-radar/);
    const count = models.length;
    win.scan = scan('13:20');
    await events.tick();
    assert.equal(scans.length, 2);
    assert.equal(scans[1].cache, 'no-store');
    assert.equal(models.length, count);
    assert.ok(out.innerHTML.includes('class="radarb"'));
    assert.doesNotMatch(out.innerHTML, /data-retry-radar/);
  }
  const denied = visit({ saved: { seen: true } });
  denied.requests[0].fail({ code: 1 });
  assert.match(denied.R.$('#loc-mini-t').textContent, /אין הרשאה/);
  assert.equal(denied.saved.loc, undefined);
  assert.equal(denied.models.length, 0);
  denied.R.$('#geo-btn').click();
  denied.R.$('#skip-location').click();
  const input = denied.R.$('#loc-q');
  input.value = 'חיפה';
  input.input();
  input.keydown({ key: 'Enter', preventDefault() {} });
  fix(denied.requests[1]);
  await flush();
  assert.equal(denied.saved.loc.name, 'חיפה');
  assert.equal(denied.R.state.loc.name, 'חיפה');

  const typing = visit({ saved: { loc: { lat: null, lon: 35 } } });
  typing.R.$('#loc-q').value = 'רח';
  typing.R.$('#loc-q').input();
  fix(typing.requests[0]);
  assert.equal(typing.R.state.loc, null);
  assert.equal(typing.R.locating, false);

  const shared = visit({ search: '?lat=31.89&lon=34.81', saved: { home: haifa } });
  shared.win.scan = scan('12:50');
  await flush();
  assert.equal(shared.requests.length, 0);
  assert.equal(shared.R.state.loc.lat, 31.89);
  assert.match(shared.out.innerHTML, /data-retry-radar/);
  shared.win.scan = scan('13:20');
  shared.out.click({ target: { closest: s => s === '[data-retry-radar]' } });
  await flush();
  assert.ok(shared.out.innerHTML.includes('class="radarb"'));
  assert.equal(shared.scans.length, 2);
  const restored = visit({ saved: { loc: haifa } });
  await flush();
  restored.win.scan = scan('13:20');
  await restored.events.online();
  assert.ok(restored.out.innerHTML.includes('class="radarb"'));

  // 07:04:30 in Israel. The marker must advance before the next network refresh.
  const delayed = visit({ saved: { loc: haifa }, start: '05:04:30' });
  delayed.win.scan = scan('06:50');
  await flush();
  const chart = () => delayed.out.innerHTML.split('class="radarb"')[1].split('class="phase"')[0];
  const marker = () => Array.from(chart().matchAll(/<i class="\w+ now" data-tip="([^\n"]+)/g), m => m[1]);
  assert.deepEqual(marker(), ['07:00 · הערכת מכ״ם לפי תנועת הגשם']);
  assert.match(chart(), /הערכת מכ״ם עד 07:50/);
  assert.match(chart(), /מדויק יותר בדקות הקרובות/);
  assert.match(chart(), /grid-column:9">עכשיו.*grid-column:14">07:25.*07:50/);
  await delayed.events.tick();
  assert.equal(delayed.scans.length, 1);
  assert.deepEqual(marker(), ['07:05 · הערכת מכ״ם לפי תנועת הגשם']);
  assert.match(chart(), /סריקת השמ״ט ב־06:50/);
  assert.match(chart(), /data-tip="06:50 · סריקת מכ״ם\n/);
  assert.match(chart(), /grid-column:10">עכשיו.*grid-column:15">07:30.*07:50/);
  assert.doesNotMatch(chart(), /hour-break/);
  delayed.win.scan = scan('07:05');
  delayed.win.withEnsemble = true;
  delayed.R.$('#fc-refresh').click();
  await flush();
  assert.deepEqual(marker(), ['07:05 · סריקת מכ״ם']);
  assert.match(chart(), /grid-column:7">עכשיו.*grid-column:13">07:35.*08:05.*09:05/);
  assert.match(chart(), /hour-break.*data-tip="08:20 · תחזית המודלים · פחות ודאית\nאם יירד, 1 מ״מ לשעה/);
  delayed.win.scan.fc2 = [75, 90, 105, 120].map(lead => ({ lead, d: [2, 100] }));
  delayed.win.scan.skill = { n: 7, '120': .8, useful: .5 };
  delayed.R.$('#fc-refresh').click();
  await flush();
  assert.match(chart(), /hour-break.*data-tip="08:20 · הערכת מכ״ם גסה\n/);
  assert.doesNotMatch(chart(), /תחזית המודלים/);
  for (const [stamp, warning] of [['06:40', 'המכ״ם לא עדכני'], ['07:05', 'כיסוי המכ״ם חלקי']]) {
    delayed.win.scan = scan(stamp);
    if (stamp === '07:05') delayed.win.scan.fc.pop();
    delayed.R.$('#fc-refresh').click();
    await flush();
    assert.ok(chart().includes(warning));
    assert.doesNotMatch(chart(), /מדויק יותר|הערכת מכ״ם עד/);
  }
  for (const saved of [{ home: haifa }, { loc: haifa }]) {
    const fixed = visit({ saved });
    assert.equal(fixed.requests.length, 0);
    assert.equal(fixed.R.state.loc.name, 'חיפה');
  }
  const unavailable = visit({ gps: false });
  assert.match(unavailable.R.$('#loc-mini-t').textContent, /חפשו יישוב/);
  assert.equal(unavailable.R.state.loc, null);
  const about = visit({ search: '?tab=about' });
  assert.equal(about.requests.length, 0);
  about.R.go('map');
  about.requests[0].fail({ code: 3 });
  assert.match(about.R.$('#loc-mini-t').textContent, /לא התקבל מיקום/);
  about.R.go('forecast');
  assert.equal(about.requests.length, 1);
  about.R.$('#geo-btn').click();
  fix(about.requests[1]);
  await flush();
  assert.match(about.R.state.loc.region, /רחובות/);
  console.log('First visit, location choices, stale radar, automatic and manual recovery passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
