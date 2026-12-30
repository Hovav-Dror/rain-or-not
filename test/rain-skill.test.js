const assert = require('node:assert/strict');
const {replay,verifyGap} = require('../server/radar_skill.js');
require('../js/stats.js');
const R = window.R, radar = R.radar;
const loc = {id:54,lat:32,lon:35};
const now = Date.parse('2026-12-30T06:00Z');
R.todayStr = () => '2026-12-30';
const skill = {n:12,n30:9,30:.8,n45:7,45:.65,n120:1,120:.9,useful:.6};
const steady = {skill, area:.3,trend:1,spread:1,consistency:97,speedChange:4};
assert.equal(radar.timing(steady).minutes,45);
assert.equal(radar.timing({...steady,skill:{...skill,n45:5}}).minutes,30);
for (const risk of [{wind:{turn:30}},{wind:{sigma:35}},{wind:{change:14}},{trend:.6},{speedChange:10},{area:.05},{spread:1.3}]) {
  assert.equal(radar.timing({...steady,...risk}).minutes,15);
}
assert(!radar.longOk({fc2:[{}],skill}));
const wind = {...loc,turn:33,change:8,at:now/1000};
const nearby = {winds:[wind],issued:new Date(now).toISOString()};
assert.equal(radar.localWind(nearby,loc),wind);
assert.equal(radar.localWind(nearby,{lat:33,lon:35}),null);
const delayed = radar.localWind({...nearby,issued:new Date(now+45*60000).toISOString()},loc);
assert.equal(delayed.delayed,true);
assert.equal(radar.timing({...steady,wind:delayed}).minutes,45);
assert.equal(radar.timing({...steady,wind:delayed,speedChange:7}).minutes,15);
assert.equal(radar.localWind({...nearby,issued:new Date(now+61*60000).toISOString()},loc),null);
const late = {step:5,chance:[1,1,1,1,1,1,0,0,0,0,0,0],past:[1]};
assert.equal(radar.gap(late,10).from,35);
assert.equal(radar.gap({...late,wind},10).from,null);
assert.equal(radar.gap({...late,chance:late.chance.slice(1)},0),null);
assert.equal(radar.gap(late,21),null);
const g={offered:0,radar:0,radarDry:0,gauge:0,gaugeDry:0};
verifyGap(g,{from:0,to:20},0,v=>v===900?null:0,{600:0,1200:0});
verifyGap(g,{from:5,to:20},0,v=>v===900?1:0,{600:0,1200:0});
verifyGap(g,{from:0,to:20},0,()=>0,{600:0});
assert.deepEqual(g,{offered:3,radar:2,radarDry:1,gauge:1,gaugeDry:1});
const group={first:'2026-12-23',last:'2026-12-29',days:7,votes:[[0,0],[100,200]],check:{enabled:false}};
const hourly = (h=7) => R.checks.hourly({'center-1':group},loc,'2026-12-31',h,1,now,1);
assert.equal(hourly().observed,50);
assert.equal(hourly().adjusted,null);
group.check.enabled=true;
assert.equal(hourly().adjusted,null);
const fit = {enabled:true,method:'weighted',pct:Array(32).fill(null),testTo:group.last};
fit.pct[1]=40;
group.fits={'1-0.1':fit,'24-0.5':fit};
assert.equal(hourly().adjusted,40);
assert.equal(R.checks.estimate(group,1,.1,2),null);
assert.equal(R.checks.estimate(group,1,.1,32),null);
const rows=R.CORE_MODELS.map((m,i)=>({m,total:i?0:1}));
const day={from:0,to:24,date:'2026-12-31'};
const interval = () => R.checks.interval({'center-1':group},loc,day,.5,rows,now+4*36e5);
assert.equal(interval().p,40);
rows[1].partial=true;
assert.equal(interval(),null);
rows[1].partial=false;
fit.testTo='2026-12-26';
assert.equal(interval(),null);
fit.testTo=group.last;
assert.equal(hourly(13),null);
group.last='2026-12-25';
assert.equal(hourly(),null);

(async () => {
  const grid={n:32.2,s:31.8,w:34.8,e:35.2,nx:21,ny:21};
  const stamp = m => new Date(now+(m+120)*60000).toISOString().slice(0,16);
  const frame = m => ({t:stamp(m),d:[1,441]});
  const frames=Array.from({length:13},(_,i)=>[now/1000+300*i,{
    ...nearby,time:stamp(i*5),step:5,grid,levels:[.2,1],past:[frame(i*5)],
    fc:Array.from({length:12},(_,k)=>frame(i*5+(k+1)*5))
  }]);
  const result=await replay({sites:[loc],end:now/1000+1,latest:now/1000+3600,gauges:{}},frames);
  assert.equal(result.issues,1);
  assert.equal(result.table['variableWind-30'].wet,1);
  assert.equal(result.table['all-30'].live,0);
  assert.equal(result.table['all-60'].n,1);
  assert.match(R.stats.radarReport({...result,first:'2026-12-29',last:'2026-12-29',days:1}),/אימות מכ״ם/);
  console.log('Confidence, calibration, complete gap coverage and radar replay passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
