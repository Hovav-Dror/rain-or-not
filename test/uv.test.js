// Offline UV checks through the forecast loader and the in-memory request cache.
const assert = require('node:assert/strict');
global.window = {};
global.document = { addEventListener() {} };
require('../js/core.js');
require('../js/forecast.js');
const R = window.R;
const out = { querySelector: () => null, querySelectorAll: () => [] };
R.$ = selector => selector === '#fc-out' ? out : {};
R.todayStr = () => '2026-12-21';
R.nowHour = () => 9;
R.ims.forecast = R.ims.gauge = R.ims.warnings = R.google.forecast = R.radar.at = async () => null;
const time = Array.from({ length: 49 }, (_, i) => R.hourKey(R.addDays(R.todayStr(), Math.floor(i / 24)), i % 24));
const hourly = { time, precipitation: time.map(() => 0), temperature_2m: time.map(() => 15) };
const peaks = [6, 5.99, null, undefined, 11.1, 0, 2, 3, 5, 7, 8, 10, -1, 3.8, 12];
const levels = ['high', 'high', 'missing', 'missing', 'extreme', 'low', 'low',
  'moderate', 'moderate', 'high', 'very-high', 'very-high', 'missing', 'moderate', 'extreme'];
let contexts = 0;
global.fetch = async url => {
  const q = new URL(url).searchParams;
  const response = { hourly };
  if (q.get('hourly').includes('cloud_cover')) {
    assert.equal(q.get('daily'), 'uv_index_max');
    assert.ok(q.get('hourly').split(',').includes('uv_index'));
    contexts++;
    const peak = peaks[+q.get('latitude') - 30];
    if (peak !== undefined) {
      // The row at 09:00 uses 10:00's mean. Midnight belongs to the 23:00 row.
      response.hourly = { ...hourly, uv_index: time.map((_, h) => h === 10 ? peak : h === 24 ? 8 : 0) };
    }
    if (peak !== undefined) response.daily = { time: ['2026-12-20', R.todayStr()], uv_index_max: [9, peak] };
  } else assert.equal(q.has('daily'), false);
  return { ok: true, json: async () => response };
};
(async () => {
  for (const i of [0, 1, 0, ...peaks.slice(2).map((_, i) => i + 2), 0]) {
    R.state.loc = { name: 'בדיקה', lat: 30 + i, lon: 35 };
    R.forecast.show();
    await new Promise(resolve => setImmediate(resolve));
    assert.match(out.innerHTML, /class="nowb"/);
    const badges = out.innerHTML.match(/<details class="uv-info">[\s\S]*?<\/details>/g) || [];
    assert.equal(badges.length, 1);
    const badge = badges[0];
    assert.ok(badge.includes('uv-peak uv-' + levels[i] + '"'));
    const missing = levels[i] === 'missing';
    assert.ok(badge.includes('צפוי היום <bdi>' + (missing ? '—' : Math.round(peaks[i])) + '</bdi>'));
    const table = out.innerHTML.split('<table class="ptable">').at(-1).split('</table>')[0];
    assert.match(table, />UV<\/th><\/tr>/);
    const cells = table.match(/<td class="uv-hour [^>]+>[^<]*<\/td>/g);
    assert.equal(cells.length, 15);
    assert.ok(cells[0].includes('uv-' + levels[i] + '"'));
    assert.ok(cells[0].endsWith('>' + (missing ? '—' : Math.round(peaks[i])) + '</td>'));
    assert.ok(cells[14].endsWith('>' + (peaks[i] === undefined ? '—' : 8) + '</td>'));
    assert.match(badge, missing ? /אין כרגע תחזית/ : /רמת הקרינה בשיא/);
  }
  hourly.precipitation[10] = 1;
  R.forecast.rerender();
  assert.match(out.innerHTML, /אופייני \/ שיא.*uv-hour uv-high[^>]*>6</s);
  assert.equal(contexts, peaks.length + 1); // Warm return, then eviction.
  console.log('UV threshold, date, missing values, location changes and cache limit passed');
})();
