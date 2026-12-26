// Offline rendering checks. Run with node test/forecast-hours.test.js
const assert = require('node:assert/strict');
global.window = {};
global.document = { addEventListener() {} };
require('../js/core.js');
require('../js/forecast.js');
const R = window.R;
const out = { querySelector: () => null, querySelectorAll: () => [] };
R.$ = selector => selector === '#fc-out' ? out : {};
R.todayStr = () => '2026-12-19';
R.nowHour = () => 8;
const time = Array.from({ length: 49 }, (_, i) => R.hourKey(R.addDays(R.todayStr(), Math.floor(i / 24)), i % 24));
const hourly = {
  time, precipitation: time.map((_, i) => i === 8 ? 2 : 0),
  temperature_2m: time.map((_, i) => 10 + i),
  apparent_temperature: time.map((_, i) => 8 + i),
  cloud_cover: time.map(() => 70),
  wind_gusts_10m: time.map((_, i) => i === 9 ? 37 : i === 24 ? 44 : null)
};
// Some model responses contain precipitation alone.
R.fetchJSON = async url => String(url).includes('models=gfs_seamless')
  ? { hourly:{time,precipitation:hourly.precipitation} } : { hourly };
R.ims.forecast = R.ims.warnings = R.radar.at = async () => null;
let chance = 10, rain = 0;
R.google.forecast = async () => ({
  place: { name: 'בדיקה' }, km: 0, issued: '2026-12-19T06:00',
  ser: { rain: { get: () => rain }, chance: { get: (_, h) => h >= 20 ? chance : 5 } }
});
const yesterday = '2026-12-18';
let prev = 3.1, current = 0, lastRain = 2.5, missingRain = false, noHistory = false;
R.ims.gauge = async () => ({
  st: { he: 'בדיקה' }, km: 1, ser: { get: (d, h) => d === yesterday
    ? (noHistory || (missingRain && h === 1) ? null : h === 23 ? lastRain : 0)
    : h === 7 ? 3 : 0 },
  tser: { get: (d, h) => d === yesterday ? (noHistory ? null : prev) : h === 8 ? current : 0 },
  fser: { get: d => noHistory || (d !== yesterday && !hourly.wind_speed_10m) ? null : -2 }
});

(async () => {
  const params = new URL(R.api.context(R.state.loc)).searchParams;
  assert.match(params.get('hourly'), /wind_speed_10m,wind_gusts_10m/);
  assert.equal(params.get('wind_speed_unit') ?? 'kmh', 'kmh');
  R.forecast.show();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(out.innerHTML.includes('class="hourly"'), out.innerHTML.slice(0, 160));
  const [past, future] = out.innerHTML.split('<details class="earlier">')[1].split('</details>');
  assert.equal(past.match(/<tr><th>\d\d:00/g).length, 8);
  assert.match(past, /07:00.*>0°.*≈15°.*>3\.0<.*06:00/);
  assert.match(past, /תחנת בדיקה.*הערכת מודלים/);
  assert.match(future, /מורגש.*עננות.*סיכוי לגשם.*08:00.*18°.*16°.*70%/s);
  assert.doesNotMatch(future, /אופייני/);
  assert.match(future, /רוח –, משב עד 37/);
  hourly.wind_speed_10m = time.map((_, h) => h === 8 ? 18 : 0);
  chance = 20;
  R.forecast.rerender();
  assert.match(out.innerHTML, /אופייני \/ שיא/);
  assert.match(out.innerHTML, /רוח 18, משב עד 37/);
  assert.match(out.innerHTML, /רוח 0, משב עד 44/);
  delete hourly.wind_speed_10m;
  chance = 10;
  rain = 0.1;
  R.forecast.rerender();
  assert.match(out.innerHTML, /אופייני \/ שיא/);
  rain = 0;
  hourly.precipitation[9] = 0.1;
  R.forecast.rerender();
  assert.match(out.innerHTML, /אופייני \/ שיא/);
  hourly.precipitation[9] = null;
  R.forecast.rerender();
  assert.match(out.innerHTML, /אופייני \/ שיא/);
  hourly.precipitation[9] = 0;
  hourly.cloud_cover.fill(null);
  hourly.apparent_temperature.fill(null);
  R.forecast.rerender();
  const dryTable = out.innerHTML.split('<details class="earlier">')[1].split('</details>')[1];
  assert.match(dryTable, /סיכוי לגשם/);
  assert.doesNotMatch(dryTable, /עננות|מורגש/);
  const history = () => out.innerHTML.split('<details class="yesterday">')[1].split('</details>')[0];
  const compare = () => history().split('</table>')[0];
  const title = () => history().split('</summary>')[0];
  assert.match(compare(), /08:00.*3°.*0°.*−3°/);
  assert.match(compare(), /גשם במ״מ.*2\.5.*3\.0.*\+0\.5/);
  assert.equal(history().split('</table>')[1].match(/<tr[ >]/g).length, 25);
  assert.match(history(), /23:00.*3°.*-2°.*2\.5/);
  // Constant day, colder mornings and an afternoon reversal, then a wind-only change.
  prev = 0;
  hourly.temperature_2m.fill(-3);
  R.forecast.rerender();
  assert.match(title(), /קר בכ־3° מאתמול/);
  hourly.temperature_2m.fill(4, 12);
  R.forecast.rerender();
  assert.match(title(), /בבוקר קר, בצהריים חם/);
  hourly.temperature_2m.fill(0);
  hourly.temperature_2m.fill(4, 12, 17);
  R.forecast.rerender();
  assert.match(title(), /בצהריים חם בכ־4°/);
  hourly.temperature_2m.fill(0.8);
  R.forecast.rerender();
  assert.match(title(), /דומה לאתמול/);
  hourly.temperature_2m.fill(0);
  hourly.relative_humidity_2m = time.map(() => 100);
  hourly.wind_speed_10m = time.map(() => 6);
  lastRain = 0;
  R.forecast.rerender();
  assert.match(title(), /ירגיש קר בכ־4°/);
  assert.match(compare(), /מורגש מינ׳.*-2°.*-6°.*−4°/);
  missingRain = true;
  R.forecast.rerender();
  assert.match(compare(), /גשם במ״מ.*>–<.*3\.0.*>–</);
  assert.match(history(), /נתונים חלקיים/);
  current = null;
  R.nowHour = () => 0;
  R.forecast.rerender();
  assert.doesNotMatch(out.innerHTML, /class="earlier"/);
  assert.match(compare(), /00:00/);
  prev = null;
  hourly.wind_speed_10m.fill(null);
  R.forecast.rerender();
  assert.match(history(), /אתמול לפי שעה/);
  noHistory = true;
  R.forecast.rerender();
  assert.doesNotMatch(out.innerHTML, /class="yesterday"/);
  console.log('Forecast history and dry hours passed');
})();
