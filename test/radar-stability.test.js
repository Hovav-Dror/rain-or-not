// Run with node test/radar-stability.test.js
const assert = require('node:assert/strict');
global.window = {};
require('../js/core.js');
const r = window.R.radar;
const loc = { lat: 32, lon: 35 };
const grid = { n: 32.21, s: 31.79, w: 34.75, e: 35.25, nx: 21, ny: 21 };
const u = new Uint8Array(441);
u[220] = 3;
u[226] = 1; // light rain ~13 km away, outside the baseline radius at +60
const j = { grid, levels: [.2, 1, 5], step: 5, past: [{ u }], fc: Array(12).fill({ u }) };
r.load = async () => j;
async function check() {
  const baseline = await r.at(loc);
  const set = pair => { j.stability = { spacing: 10, rows: [[], [null, pair]] }; };
  for (const pair of [null, [100, 100], [100, null]]) {
    set(pair);
    const result = await r.at(loc);
    assert.deepEqual(result.chance, baseline.chance);
    assert.deepEqual(result.fc, baseline.fc);
  }
  set([70, null]);
  assert.equal(r.spread(j, loc), 1.25);
  set([70, 70]);
  const result = await r.at(loc);
  assert.equal(result.spread, 1.5);
  assert.equal(result.chance[0], 0.5);
  assert.notEqual(result.chance[11], baseline.chance[11]);
  assert.ok(result.fc[11] < baseline.fc[11] && result.fc[11] > 1);
  assert.equal(r.reach(75, result.spread), r.reach(75));
  u[220] = 0;
  u[222] = 1;
  const nearby = await r.at(loc);
  assert.ok(nearby.chance[1] > 0 && nearby.chance[1] < 0.5);
  assert.equal(nearby.fc[1], Math.sqrt(.2));
  console.log('Radar spread tests passed');
}
check().catch(e => { console.error(e); process.exitCode = 1; });
