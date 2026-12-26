// node test/air.test.js — regional forecast, clock alignment, cache and races.
const assert = require('node:assert/strict');
global.window = {};
global.document = { addEventListener() {} };
require('../js/core.js');
require('../js/air.js');
const R = window.R;
const today = '2026-12-31';
R.todayStr = () => today;
R.nowHour = () => 22;
const sample = value => ({
  time: ['2026-12-31T22:00', '2027-01-01T01:00', '2027-01-01T07:00'],
  us_aqi: [value, 22, 55], us_aqi_pm2_5: [value], us_aqi_ozone: [20]
});
for (const [n, grade] of [[0, 'good'], [50, 'good'], [51, 'moderate'], [100, 'moderate'],
  [101, 'sensitive'], [150, 'sensitive'], [151, 'poor'], [200, 'poor'], [201, 'very-poor'],
  [300, 'very-poor'], [301, 'hazard']]) {
  assert.equal(R.air.outlook(sample(n), today, 22).color, grade);
}
for (const n of [null, undefined, -1, NaN]) assert.equal(R.air.outlook(sample(n), today, 22), null);
assert.equal(R.air.outlook(sample(1), today, 21), null);
const result = R.air.outlook(sample(56), today, 22);
assert.match(result.leaders[0], /PM2.5/);
assert.deepEqual(result.next.map(x => x.value), [22, null, 55, null]);
assert.equal(result.next[0].label, 'מחר 01:00');

const button = {}, badge = {}, body = { querySelector: () => button };
const el = { isConnected: true, querySelector: s => s === '.air-value' ? badge : s === '.air-data' ? body : { setAttribute() {} } };
R.$ = () => el;
R.currentTab = 'forecast';
const waits = [], requests = [];
global.setTimeout = (fn, ms) => { if (ms === 50) waits.push(fn); };
global.fetch = (url, opts) => new Promise(resolve => {
  assert.equal(opts.cache, 'no-store');
  assert.equal(opts.credentials, 'omit');
  requests.push({ url, opts, resolve: v => resolve({ ok: v != null, json: async () => ({ hourly: sample(v) }) }) });
});
function mount(force = false) {
  R.air.mount(force);
  return waits.shift()();
}
(async () => {
  R.state.loc = { lat: 32.08, lon: 34.78 };
  const old = mount();
  R.state.loc = { lat: 31.77, lon: 35.21 };
  const fresh = mount();
  assert.ok(requests[0].opts.signal.aborted);
  assert.match(requests[1].url, /latitude=31.77/);
  requests[1].resolve(71);
  await fresh;
  requests[0].resolve(51);
  await old;
  assert.equal(badge.textContent, 71);
  await mount();
  assert.equal(requests.length, 2);
  const failure = mount(true);
  requests[2].resolve(null);
  await failure;
  assert.equal(badge.textContent, '—');
  const retry = button.onclick();
  requests[3].resolve(0);
  await retry;
  assert.equal(badge.textContent, 0);
  console.log('Air quality levels, rollover, missing data, cache, retry and location change passed');
})();
