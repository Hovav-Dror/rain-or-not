// node test/skill-panel.test.js [published model-skill.json]
const fs = require('node:fs');
const assert = require('node:assert/strict');
global.window = {};
require('../js/core.js');
require('../js/stats.js');
const R = window.R;
const nodes = {};
R.$ = key => nodes[key] ??= {};
const example = {
  n:1000,days:7,first:'2026-12-23',last:'2026-12-29',starts:100,stops:92,
  scores:Array.from({length:6},()=>({hit:12,miss:4,false:3,mae:.15,moderate:[0,0,0],heavy:[1,2,3],start:11,stop:12})),
  votes:Array.from({length:6},()=>[30,100])
};
const data = process.argv[2] ? JSON.parse(fs.readFileSync(process.argv[2])) :
  {threshold:.1,models:R.CORE_MODELS.map(m=>m.fc||m.id),groups:{'all-1':example,'center-2':example}};
const fit = {method:'weighted', enabled:true, raw:.1, score:.08, frequency:.09, weighted:.08,
  weights:[.4,.3,.2,.1,0], n:2500, wetDays:13, trainN:7000, tuneN:2200,
  trainFrom:'2025-12-01',trainTo:'2026-03-31',testFrom:'2026-12-02',testTo:'2026-12-29'};
example.fits={'1-0.1':fit, '3-0.5':{...fit,enabled:false,method:'frequency'}};
assert.match(R.stats.fitReport(example,1,.1,'center'),/השגיאה ירדה ב־20%/);
assert.match(R.stats.fitReport(example,1,.1,'center'),/אירופי 40%/);
assert.match(R.stats.fitReport(example,3,.5,'north'),/לא עברה/);
assert.match(R.stats.fitReport(example,3,.5,'north'),/להשוואה בלבד/);
assert.match(R.stats.fitReport(example,3,5,'north'),/אין מספיק/);
R.$('#fit-hours').value='1';
R.$('#fit-mm').value='0.1';
const lead=R.$('#check-lead');
lead.options=['1','2','3','5'].map(value=>({value}));
lead.value='1';
R.$('#check-region').value='all';
R.$('#check-rain').value='rain';
R.fetchJSON = async url => url.includes('model-skill') ? data : null;
(async () => {
  await R.stats.refreshChecks();
  const panel=R.$('#auto-checks');
  assert.equal(panel.hidden,false);
  assert.equal(lead.options[3].hidden,!data.groups['all-5']);
  for (const zone of ['all','center','north','south']) {
    for (const n of ['1','2','3','5']) {
      if (!data.groups[zone+'-'+n]) continue;
      R.$('#check-region').value=zone;
      lead.value=n;
      for (const hours of [1,3,6,12,24]) for (const mm of [.1,.5,1,2,5]) {
        R.$('#fit-hours').value=String(hours);
        R.$('#fit-mm').value=String(mm);
        panel.onchange();
        const result=R.$('#fit-result').innerHTML;
        assert.doesNotMatch(result,/NaN|undefined|Infinity/);
        const f=data.groups[zone+'-'+n].fits?.[hours+'-'+mm];
        assert.match(result,!f ? /אין מספיק/ : f.enabled ? /השגיאה ירדה/ : /לא עברה/);
      }
      for (const rain of ['rain','moderate','heavy']) {
        R.$('#check-region').value=zone;
        lead.value=n;
        R.$('#check-rain').value=rain;
        panel.onchange();
        const html=R.$('#check-result').innerHTML;
        assert.match(html,/רוב המודלים/);
        assert.doesNotMatch(html,/NaN|undefined|Infinity/);
        assert.equal((html.match(/<tr>/g)||[]).length,7);
      }
    }
  }
  console.log('Skill report and region, lead and threshold changes passed',data.groups['all-1'].n);
})().catch(e=>{console.error(e);process.exitCode=1;});
