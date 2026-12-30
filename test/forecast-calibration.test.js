// Offline forecast rendering with and without sufficient ensemble members.
const assert = require('node:assert/strict');
global.window = {};
global.document = {addEventListener() {}};
require('../js/core.js');
require('../js/forecast.js');
const R = window.R;
const out = {querySelector:()=>null,querySelectorAll:()=>[]};
R.$ = selector => selector === '#fc-out' ? out : {};
R.todayStr = () => '2026-12-30';
R.nowHour = () => 1;
Date.now = () => R.localToUTC(R.todayStr(),1).getTime();
R.state.loc = {name:'רחובות',lat:31.89,lon:34.81};
R.ims.forecast = R.ims.gauge = R.ims.warnings = R.radar.at = R.google.forecast = async () => null;
const time = Array.from({length:49},(_,i)=>R.hourKey(R.addDays(R.todayStr(),Math.floor(i/24)),i%24));
const zeros = time.map(()=>0);
const ones = time.map(()=>1);
const group = {days:59,last:'2026-12-29',votes:Array.from({length:6},()=>[80,200])};
const pct = Array(32).fill(null);
pct[31] = 63;
group.fits = {'1-0.1':{enabled:true,testTo:group.last,method:'frequency',pct}};
R.checks.load = async () => ({'center-1':group});
let members = 0;
R.fetchJSON = async url => {
  if (url.includes('ensemble-api')) {
    const hourly = {time};
    for (let i=1;i<=members;i++) hourly['precipitation_member'+i] = i%2 ? ones : zeros;
    return {hourly};
  }
  return {hourly:{time,precipitation:ones,temperature_2m:ones,apparent_temperature:ones}};
};
async function render(count) {
  members = count;
  R.state.loc = {...R.state.loc,lon:R.state.loc.lon+.02};
  R.forecast.show();
  await new Promise(resolve=>setImmediate(resolve));
  return out.innerHTML;
}
(async () => {
  const fallback=await render(6); // 18 members
  assert(fallback.includes('63%†') && fallback.includes('לאחר כיול המודלים'));
  const ensemble=await render(8); // 24 members
  assert(ensemble.includes('50%') && ensemble.includes('לאחר כיול המודלים <b>63%</b>'));
  assert(!ensemble.includes('63%†'));
  R.settings.extra=['ukmo_seamless'];
  const custom=await render(0);
  assert(!custom.includes('לאחר כיול המודלים') && !custom.includes('63%†'));
  console.log('Hourly calibration, ensemble precedence and custom model fallback passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
