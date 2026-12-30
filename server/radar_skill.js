// Replay forecasts against exact later observations at gauge locations.
// The same point forecast, confidence rules and gap finder run on the site.
const path = require('node:path');
const readline = require('node:readline');
global.window = {};
require(process.env.WEATHER_CORE || path.resolve(__dirname, '../js/core.js'));
const radar = window.R.radar;

function verifyGap(stats, gap, t, at, gauge) {
  if (gap?.from == null) return;
  stats.offered++;
  const start = t + Math.round(gap.from * 60), end = t + gap.to * 60;
  let wet = false, complete = true;
  for (let v = t + 300; v <= end; v += 300) {
    if (v < start) continue;
    const rate = at(v);
    if (rate == null) complete = false;
    else if (rate >= .2) wet = true;
  }
  if (complete) {
    stats.radar++;
    if (!wet) stats.radarDry++;
  }
  // Never attribute rain outside the recommendation to it. Only full,
  // exactly aligned ten-minute accumulation intervals can verify a whole gap.
  if (start % 600 || end % 600) return;
  const amounts = [];
  for (let v = start + 600; v <= end; v += 600) {
    if (!Number.isFinite(gauge[v]) || gauge[v] < 0) return;
    amounts.push(gauge[v]);
  }
  stats.gauge++;
  if (amounts.every(x => x === 0)) stats.gaugeDry++;
}

function add(table, key, wet, base, live, trial, rate, intensity) {
  const s = table[key] ??= { n:0, wet:0, base:0, live:0, trial:0, abs:0 };
  s.n++;
  s.wet += +wet;
  s.base += (base - wet)**2;
  s.live += (live - wet)**2;
  s.trial += (trial - wet)**2;
  if (wet) s.abs += Math.abs(rate - intensity);
}

async function replay(meta, frames) {
  const table = {}, gaps = {offered:0, radar:0, radarDry:0, gauge:0, gaugeDry:0};
  const obs = new Map();
  let issues = 0;
  const timingCounts = {start:0,starts:0,predictedStarts:0,stop:0,stops:0,predictedStops:0};
  for (const [t,j] of frames) {
    for (const f of j.past) {
      const v = radar.utc(f.t) / 1000;
      if (v <= t && t-v <= 3600 && !obs.has(v)) obs.set(v, [j,f]);
    }
  }
  for (const [t,j] of frames) {
    if (t >= meta.end || t + 3600 > meta.latest || radar.utc(j.time)/1000 !== t) continue;
    const age = (Date.parse(j.issued)/1000 - t)/60;
    if (!(age >= 0 && age <= 20)) continue;
    issues++;
    const original = {...j, stability:null};
    for (const site of meta.sites) {
      const at = v => {
        const pair = obs.get(v);
        if (!pair) return null;
        const [source, frame] = pair;
        const c = radar.cell(source.grid,site.lat,site.lon);
        if (c < 0) return null;
        const lv = radar.cells(frame)[c];
        return lv == null ? null : radar.rate(source,lv);
      };
      radar.load = async () => j;
      const rd = await radar.at(site);
      if (!rd) continue;
      const timing = radar.timing(rd);
      radar.load = async () => original;
      const baseline = rd.spread > 1 ? await radar.at(site) : rd;
      // A wider radius under variable surface winds is evaluated in shadow only.
      let trial = rd;
      if (timing.variableWind && rd.spread < 1.5) {
        const [y,x] = radar.rc(j.grid,site.lat,site.lon).map(v => Math.round(v/10));
        const rows = [];
        rows[y] = [];
        rows[y][x] = [70,70];
        radar.load = async () => ({...j, stability:{spacing:10,rows}});
        trial = await radar.at(site);
      }
      verifyGap(gaps, radar.gap(rd, age), t, at, meta.gauges[site.id] || {});
      const groups = ['all', 'horizon'+timing.minutes,
        rd.wind ? timing.variableWind ? 'variableWind' : 'steadyWind' : 'unknownWind',
        rd.wind?.delayed ? 'delayedWind' : rd.wind ? 'recentWind' : 'noWind',
        rd.spread > 1 ? 'adjusted' : rd.consistency == null ? 'unknownDirection' : 'steadyDirection',
        rd.speedChange == null ? 'unknownSpeed' : rd.speedChange >= 10 ? 'changingSpeed' : 'steadySpeed',
        rd.trend == null ? 'unknownTrend' : rd.trend >= 1.5 ? 'growing' : rd.trend <= .67 ? 'fading' : 'steady',
        timing.scattered ? 'scattered' : rd.area >= .15 ? 'widespread' : 'dry'];
      for (let i = 0; i < rd.chance.length; i++) {
        const lead = (i+1)*rd.step;
        if (lead <= age) continue; // already elapsed by publication
        const rate = at(t+lead*60);
        if (rate == null) continue;
        const previous = at(t+(lead-5)*60);
        if (previous != null) {
          const prior = i ? rd.chance[i-1] : Number(rd.past.at(-1) >= .2);
          const start = previous < .2 && rate >= .2;
          const stop = previous >= .2 && rate < .2;
          const starts = prior < .5 && rd.chance[i] >= .5;
          const stops = prior >= .25 && rd.chance[i] < .25;
          timingCounts.starts += start;
          timingCounts.stops += stop;
          timingCounts.predictedStarts += starts;
          timingCounts.predictedStops += stops;
          timingCounts.start += start && starts;
          timingCounts.stop += stop && stops;
        }
        for (const group of groups) add(table, group+'-'+lead, rate>=.2,
          baseline.chance[i],rd.chance[i],trial.chance[i],rate,rd.fc[i]);
      }
    }
  }
  return {issues, gaps, table, timingCounts};
}

if (require.main === module) (async () => {
  let meta;
  const frames = [];
  const result = {issues:0,gaps:{},table:{},timingCounts:{}};
  const merge = (target, source) => {
    for (const [k,v] of Object.entries(source)) target[k] = (target[k] || 0) + v;
  };
  async function flush(end) {
    const r = await replay({...meta,end:Math.min(end,meta.end)},frames);
    result.issues += r.issues;
    merge(result.gaps,r.gaps);
    merge(result.timingCounts,r.timingCounts);
    for (const [key,s] of Object.entries(r.table)) merge(result.table[key] ??= {},s);
    while (frames.length && frames[0][0] < end) frames.shift();
  }
  for await (const line of readline.createInterface({input:process.stdin})) {
    if (!meta) meta = JSON.parse(line);
    else {
      frames.push(JSON.parse(line));
      // Keep two extra hours for later scans that include missing observations.
      if (frames.at(-1)[0] - frames[0][0] >= 10800) await flush(frames[0][0]+3600);
    }
  }
  await flush(Infinity);
  console.log(JSON.stringify(result));
})().catch(e => { console.error(e); process.exitCode=1; });
module.exports = {verifyGap,replay};
