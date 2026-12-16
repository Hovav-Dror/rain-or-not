// node research/radar-stability.js <directory of archived radar trial files>
// Replay the same scans twice. No interpolation across missing observations.
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
global.window = {};
require('../js/core.js');
const radar = window.R.radar;
const dir = process.argv[2];
const files = fs.readdirSync(dir).filter(f => /^\d{8}T\d{4}\.json\.gz$/.test(f)).sort();
const read = f => JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, f))));
const stats = {};
function tally(key, wet, rate, a, b, i) {
  const s = stats[key] ??= { n: 0, wet: 0, brier: [0, 0], wetMAE: [0, 0], issues: new Set() };
  s.n++;
  s.issues.add(a.time);
  if (wet) s.wet++;
  [a, b].forEach((v, k) => {
    s.brier[k] += (v.chance[i] - Number(wet)) ** 2;
    if (wet) s.wetMAE[k] += Math.abs(v.fc[i] - rate);
  });
}
async function report() {
  if (!files.length) throw Error('No trial files');
  const actual = new Map();
  let missing = 0, pending = 0, pairs = 0, withStability = 0;
  const latest = radar.utc(read(files.at(-1)).time);
  for (const file of files.reverse()) {
    const j = read(file), original = { ...j, stability: null };
    const time = radar.utc(j.time);
    for (const t of actual.keys()) if (t > time + 3600000) actual.delete(t);
    actual.set(time, j.past[0]);
    if (j.stability) withStability++;
    const truth = j.fc.map(f => actual.get(radar.utc(f.t)));
    truth.forEach((frame, i) => {
      if (frame) return;
      if (radar.utc(j.fc[i].t) > latest) pending++;
      else missing++;
    });
    pairs += truth.filter(Boolean).length;
    if (!truth.some(Boolean)) continue;
    for (let y = 0; y < 52; y++) for (let x = 0; x < 38; x++) {
      const loc = { lat: 30.825 + y * .05, lon: 34.025 + x * .05 };
      radar.load = async () => original;
      const a = await radar.at(loc);
      const changed = radar.spread(j, loc) > 1;
      radar.load = async () => j;
      const b = changed ? await radar.at(loc) : a;
      const cell = radar.cell(j.grid, loc.lat, loc.lon);
      truth.forEach((frame, i) => {
        if (!frame) return;
        const rate = radar.rate(j, radar.cells(frame)[cell]);
        const score = key => tally(key, rate >= .2, rate, a, b, i);
        score('all');
        score('all+' + (i + 1) * j.step);
        if (changed) {
          score('adjusted');
          score('adjusted+' + (i + 1) * j.step);
          score('adjusted ' + j.time.slice(0, 10));
        }
      });
    }
  }
  console.log({ scans: files.length, withStability, pairs, missing, pending,
    first: files.at(-1), last: files[0] });
  console.log('Each pair is [baseline, deployed]. Wet MAE uses observed wet cells only.');
  for (const s of Object.values(stats)) {
    s.issues = s.issues.size;
    s.brier = s.brier.map(v => v / s.n);
    s.wetMAE = s.wetMAE.map(v => s.wet ? v / s.wet : null);
  }
  console.log(JSON.stringify(stats, null, 2));
}
report().catch(e => { console.error(e); process.exitCode = 1; });
