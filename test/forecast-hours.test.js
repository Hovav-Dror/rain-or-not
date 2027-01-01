// Offline rendering checks. Run with node test/forecast-hours.test.js
const assert = require('node:assert/strict');
global.window = {};
global.document = { addEventListener() {} };
require('../js/core.js');
require('../js/forecast.js');
const R = window.R;
R.state.loc = { name: 'רחובות', lat: 31.89, lon: 34.81 };
const scroll = { scrollTop: 0, scrollHeight: 500 };
const hourlyPanel = { open: true, addEventListener(type, fn) { this[type] = fn; } };
const earlierPanel = {
  open: false, closest: () => hourlyPanel, querySelector: () => scroll,
  addEventListener(type, fn) { this[type] = fn; }
};
const out = { querySelector: () => null, querySelectorAll: selector => selector === '.earlier' ? [earlierPanel] : [] };
const days = {};
R.$ = selector => selector === '#fc-out' ? out : selector === '#fc-days' ? days : {};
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
  const pastHours = Array.from(past.matchAll(/<tr><th>(\d\d:00)/g), m => m[1]);
  assert.deepEqual(pastHours, Array.from({ length: 8 }, (_, h) => R.hh(h)));
  earlierPanel.open = true;
  earlierPanel.toggle();
  assert.equal(scroll.scrollTop, scroll.scrollHeight);
  earlierPanel.open = false;
  assert.match(past, /07:00.*>0°.*≈15°.*>3\.0</);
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
  // A later model update must not rewrite the forecast saved before 07:00.
  const storage = new Map();
  global.localStorage = { getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v) };
  const actualNow = Date.now;
  R.state.loc = {name:'רחובות',lat:31.90,lon:34.81}; // start a new load with the test clock
  const visitAt = async (h, minute) => {
    Date.now = () => R.localToUTC(R.todayStr(), h).getTime() + minute * 60000;
    R.nowHour = () => h;
    R.forecast.show();
    await new Promise(resolve => setImmediate(resolve));
    return out.innerHTML.split('<details class="earlier">')[1]?.split('</details>')[0];
  };
  const entry = (h, minutes, rain) => ({at: R.localToUTC(R.todayStr(), h).getTime() - minutes * 60000, rain, temp: 9});
  const earlier = {
    [time[0]]: entry(0, 40, 0),
    [time[4]]: entry(4, 181, 8),
    [time[5]]: entry(5, 0, 7),
    [time[6]]: {...entry(6, 50, 0), chance: 0},
    [time[7]]: {...entry(7, 110, 1.5), chance: 65}
  };
  const empty = { get: () => null };
  R.ims.forecast = async () => ({place: {name:'רחובות'}, km: 1, earlier, ser: {rain:empty, temp:empty, chance:empty}});
  hourly.temperature_2m.fill(17);
  hourly.precipitation[8] = 2;
  await visitAt(6, 40);
  assert.equal(JSON.parse(storage.get('rn:earlier')).length, 3);
  hourly.temperature_2m.fill(21);
  hourly.precipitation[8] = 0;
  const comparison = await visitAt(8, 5);
  assert.equal(comparison.match(/class="prior"/g).length, 3);
  assert.match(comparison, /טמפ׳.*מורגש.*גשם<br>במ״מ.*סיכוי<br>לגשם/);
  assert.match(comparison, /temp-col.*feel-col.*mm-col.*prob-col/);
  assert.match(comparison, /<td class="tmp">.*?<\/td><td class="feels">/);
  assert.match(comparison, /saved-chance" rowspan="2">–<.*>9°<.*>0<.*שמ״ט <bdi>אתמול 23:20/);
  assert.match(comparison, /06:00.*>0%<.*שמ״ט <bdi>05:10/);
  assert.match(comparison, /07:00.*>3\.0<.*>100%<.*>17°<.*>2\.0<.*האתר <bdi>06:40/);
  assert.doesNotMatch(comparison, />65%<|>21°</);
  hourly.precipitation[9] = 1;
  R.state.loc = {name:'חיפה',lat:32.8,lon:35};
  const otherPlace = await visitAt(8, 15);
  assert.match(otherPlace, /סיכוי<br>לגשם.*גשם<br>במ״מ.*טמפ׳.*מורגש/);
  assert.match(otherPlace, /prob-col.*mm-col.*temp-col.*feel-col/);
  assert.match(otherPlace, /<tr class="prior"><td class="amount">.*?<td class="tmp">.*?<td class="feels">.*?<td class="origin">/);
  const nextHours = out.innerHTML.split('<details class="earlier">')[1].split('</details>')[1];
  assert.match(nextHours, /prob-col.*mm-col.*temp-col.*google-col.*wind-col/);
  assert.match(nextHours, /אופייני.*טמפ׳.*גוגל.*רוח/);
  assert.match(nextHours, /class="amount".*class="tmp".*class="gcol".*class="wind"/);
  assert.match(otherPlace, /07:00.*class="wxc".*class="saved-chance".*>65%<.*>3\.0<.*>1\.5<.*שמ״ט <bdi>05:10/);
  assert.doesNotMatch(otherPlace, /האתר <bdi>/);
  R.ims.gauge = async () => null;
  const estimated = await visitAt(8, 25);
  assert.match(estimated, /≈/);
  assert.doesNotMatch(estimated, /class="prior"|>65%</);
  // Station readings replace the current forecast, but tomorrow belongs only to the rolling chart.
  R.ims.forecast = R.google.forecast = async () => null;
  hourly.precipitation.fill(0);
  hourly.temperature_2m.fill(17);
  hourly.temperature_2m[24] = 22;
  hourly.apparent_temperature.fill(15);
  hourly.wind_gusts_10m.fill(10);
  const now = { t:18, f:16, at:'2026-12-19 13:10' };
  R.ims.gauge = async () => ({st:{he:'בדיקה'}, km:1, now, ser:empty,
    tser:{get:(_,h) => h === 6 ? 9 : null}});
  await visitAt(13, 16);
  const bars = key => out.innerHTML.split('data-series="' + key + '"')[1]?.split('</div>')[0];
  assert.match(days.innerHTML.split('</button>')[0], /18°\/9°/);
  assert.match(out.innerHTML, /עכשיו 18°.*מורגש 16°/s);
  assert.match(out.innerHTML, /עד חצות.*17°–18°/);
  assert.match(bars('temp'), /שיא <bdi>22°<.*מחר ב־00:00/);
  assert.match(bars('temp'), /13:00">18°/);
  assert.match(bars('feel'), /13:00">16°/);
  assert.match(out.innerHTML.split('<details class="earlier">')[1].split('</details>')[1], /13:00.*18°.*16°/s);
  now.at = '2026-12-19 23:10';
  now.t = 8;
  now.f = null;
  await visitAt(23, 15);
  assert.match(days.innerHTML.split('</button>')[0], /17°\/8°/);
  for (const key of ['temp','feel','wind']) {
    assert.deepEqual([...bars(key).matchAll(/<small>(..)<\/small>/g)].map(m => m[1]),
      ['23','00','01','02','03','04','05','06','07','08','09','10']);
  }
  assert.match(bars('temp'), /23:00">8°.*00:00">22°/);
  assert.match(bars('feel'), /23:00">15°/);
  Date.now = actualNow;
  console.log('Forecast history and dry hours passed');
})();
