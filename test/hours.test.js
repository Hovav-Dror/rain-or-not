// Hour conventions: rain is stamped at the end of the hour it covers, temperature at the moment it was read.
// Every window lookup is about the hour h..h+1. Run: node test/hours.test.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');

const ctx = { window: {}, console, Intl, Date, Math, JSON, Map, Promise, setTimeout, clearTimeout };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/core.js'), 'utf8'), ctx);
const R = ctx.window.R;

// Open-Meteo style hourly data for 2026-12-01 00:00 .. 2026-12-02 23:00 (local time).
const time = [];
for (const d of ['2026-12-01', '2026-12-02']) for (let h = 0; h < 24; h++) time.push(`${d}T${String(h).padStart(2, '0')}:00`);
const at = k => time.indexOf(k);
const precipitation = time.map(() => 0), temperature_2m = time.map((_, i) => 10 + i);
precipitation[at('2026-12-01T09:00')] = 8;  // 8 mm fell 08:00-09:00
precipitation[at('2026-12-02T00:00')] = 3;  // 3 mm fell 23:00-24:00 on 12-01
const json = { hourly: { time, precipitation, temperature_2m } };
const rain = R.series(json, 'precipitation', 'x'), temp = R.series(json, 'temperature_2m', 'x');
const total = (ser, d, f, t) => R.sumVals(R.windowVals(ser, d, f, t), true).total;

let ok = 0;
const test = (name, fn) => { fn(); ok++; console.log('ok -', name); };

test('8 mm of 08:00-09:00 count in the 08-09 window, not 09-10', () => {
  assert.strictEqual(total(rain, '2026-12-01', 8, 9), 8);
  assert.strictEqual(total(rain, '2026-12-01', 9, 10), 0);
  assert.strictEqual(total(rain, '2026-12-01', 6, 12), 8);
});
test('rain of 23:00-24:00 counts in a window that ends at 24', () => {
  assert.strictEqual(total(rain, '2026-12-01', 23, 24), 3);
  assert.strictEqual(total(rain, '2026-12-01', 20, 24), 3);
  assert.strictEqual(total(rain, '2026-12-02', 0, 1), 0);  // and not in the next morning
});
test('temperature stays at the hour it was read', () => {
  assert.strictEqual(temp.get('2026-12-01', 9), 10 + at('2026-12-01T09:00'));
  assert.deepStrictEqual([...R.windowVals(temp, '2026-12-01', 8, 10)], [10 + at('2026-12-01T08:00'), 10 + at('2026-12-01T09:00')]);
});
test('ensemble members, previous runs, probability and gusts follow the rain convention', () => {
  assert.ok(R.HOUR_ENDING('precipitation_member07') && R.HOUR_ENDING('precipitation_previous_day3'));
  assert.ok(!R.HOUR_ENDING('temperature_2m') && !R.HOUR_ENDING('apparent_temperature'));
  assert.ok(R.HOUR_ENDING('wind_gusts_10m') && R.HOUR_ENDING('precipitation_probability'));
});

// IMS gauge: obs/<id>.json is indexed by the UTC hour each value started in (server/ims-collect.py);
// rain is that hour's total, temperature the reading at its end.
(async () => {
  const start = '2026-12-01T00';  // UTC; Israel is UTC+2 in December
  const n = 48, rainArr = Array(n).fill(0), tempArr = Array.from({ length: n }, (_, i) => 100 + i);
  rainArr[6] = 8;   // UTC 06-07 = local 08:00-09:00
  rainArr[21] = 3;  // UTC 21-22 = local 23:00-24:00
  ctx.window.R.fetchJSON = async url => url.endsWith('stations.json')
    ? [{ id: 1, lat: 32, lon: 34.8, he: 'בדיקה' }]
    : { start, rain: rainArr, temp: tempArr, feel: tempArr };
  const g = await R.ims.gauge({ lat: 32, lon: 34.8 });
  assert.strictEqual(total(g.ser, '2026-12-01', 8, 9), 8);
  assert.strictEqual(total(g.ser, '2026-12-01', 9, 10), 0);
  assert.strictEqual(total(g.ser, '2026-12-01', 23, 24), 3);
  // temperature at local 09:00 is the reading at the end of UTC hour 06 (index 6), as before the fix
  assert.strictEqual(g.tser.get('2026-12-01', 9), 106);
  console.log('ok - IMS gauge: 8 mm window, 23-24 rain, temperature unchanged');
  // IMS error code -9999 is missing data; a real frost of -2°C is not
  rainArr[10] = -9999; tempArr[10] = -2; tempArr[11] = -9999;  // UTC 10 = local 12
  const g2 = await R.ims.gauge({ lat: 32, lon: 34.8 });
  assert.strictEqual(g2.ser.get('2026-12-01', 12), null);
  assert.strictEqual(g2.tser.get('2026-12-01', 13), -2);
  assert.strictEqual(g2.fser.get('2026-12-01', 13), -2);
  assert.strictEqual(g2.tser.get('2026-12-01', 14), null);
  console.log('ok - IMS gauge: -9999 is missing, -2°C stays');
  console.log(`\n${ok + 2} passed`);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
